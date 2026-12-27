/**
 * Gerador de falhas. Uma semente decide tudo: o que a pessoa faz, o que a rede entrega,
 * perde, repete ou troca, quando o processo cai, quanto o tempo anda. As invariantes são
 * conferidas depois de cada passo e outra vez no fim, com a rede boa.
 *
 * As que olham do lado da pessoa: um pedido dela nunca vira duas coisas; todo valor que ela
 * digitou, em qualquer campo, está à vista, no servidor ou numa pendência, até alguém que o viu
 * trocá-lo, excluí-lo ou descartá-lo; de um aparelho só sai o que ela digitou ou escolheu naquele
 * campo; o que foi confirmado continua na tela até uma leitura que o traga; e uma escolha só
 * mexe no que estava preso.
 *
 * Premissas do mundo simulado: um pedido sem resposta vence em cinco minutos, e restaurar
 * o servidor derruba os pedidos que ainda não chegaram.
 */

import { type RelogioControlado, relogioControlado } from "@app/base/relogio";
import { instante } from "@app/base/tempo";
import { armazemEmMemoria, transporteEmMemoria } from "@app/sync/memoria";
import {
  type Armazem,
  criarMotor,
  type Escolha,
  type EstadoDaPendencia,
  type Marcos,
  type Motor,
  type OutroLado,
  type Pendencia,
  type RegistroLocal,
  type Transacao,
  type Transporte,
  type Visao,
  type Visto,
} from "@app/sync/motor";
import {
  type Campos,
  CONTRATO,
  type Comando,
  LIMITES,
  type PedidoDeEnvio,
  type PedidoDeRecebimento,
  type Recibo,
  type RespostaDeEnvio,
  type RespostaDeRecebimento,
  type Valor,
} from "@app/sync/protocolo";
import { type Copia, criarServidorEmMemoria } from "@app/sync/servidor";
import { CATALOGO, DIA, geradorRepetivel, lerTarefa, sorteador } from "./apoio.ts";

const VENCE = 5 * 60 * 1000;
const PRAZO = LIMITES.diasAteConferir * DIA;
const SEGURAM: EstadoDaPendencia[] = [
  "conflito",
  "corrigir",
  "atencao",
  "conferir",
  "rascunho",
  "defeito",
];
/** Os campos vigiados saem do catálogo: um campo novo entra sozinho. */
const CAMPOS = Object.values(CATALOGO).flatMap((e) => (e.acao === "criar" ? e.campos : []));
/** Data não leva o nome de quem a escreveu: cada conta tem os seus séculos. */
const PRIMEIRO_ANO = { A: 2100, B: 3100 } as const;

/** Um valor que alguém digitou, e não um padrão: não se repete e diz de que conta é. */
const eDigitado = (valor: unknown): valor is string =>
  typeof valor === "string" && /^([AB]:[1-9]|[23][1-9]\d\d-\d\d-\d\d$)/.test(valor);

function donoDe(valor: string) {
  if (valor[1] === ":") return valor[0];
  return Number(valor.slice(0, 4)) < PRIMEIRO_ANO.B ? "A" : "B";
}
/** As recusas de uma escolha que a tela trata pedindo para olhar de novo. */
const RECUSAS_ESPERADAS = ["só pode ser descartado", "mudou", "recusar", "espera escolha"];

export type Contagem = Record<string, number>;

type Chamada =
  { tipo: "enviar"; pedido: PedidoDeEnvio } | { tipo: "receber"; pedido: PedidoDeRecebimento };

type Voo = Chamada & {
  instalacao: Instalacao;
  token: string;
  idade: number;
  resposta?: RespostaDeEnvio | RespostaDeRecebimento;
  /** Nulo quando o processo que pediu já morreu: o servidor ainda pode receber. */
  entregar: ((resposta: never) => void) | null;
  falhar: ((erro: Error) => void) | null;
};

interface Processo {
  motor: Motor;
  vivo: boolean;
}

interface Instalacao {
  nome: string;
  aparelho: "mac" | "web";
  titular: string;
  armazem: Armazem;
  relogio: RelogioControlado;
  token: string;
  /** O último é o motor de agora. Os anteriores ainda podem receber resposta atrasada. */
  processos: Processo[];
  /** Gravações até a queda. Zero é sem queda marcada. */
  quedaEm: number;
  /** Período em que um tipo de pedido perde quase toda resposta, e o outro passa. */
  instavel: "enviar" | "receber" | null;
  /** A época e as versões da cópia na última conferência: nenhuma das duas volta atrás. */
  copia: { epoca: number; versoes: Map<string, number>; sumidos: Set<string> };
  /** O que havia na fila na última conferência. */
  antes: Map<string, Pendencia>;
  /** Formulários e cartões que a pessoa deixou abertos. */
  telas: (Visto & { entity_id: string })[];
  cartoes: { entityId: string; atual: OutroLado | null }[];
}

export async function simular(semente: number, passos = 120, contagem: Contagem = {}) {
  const sortear = sorteador(semente);
  const ate = (limite: number) => Math.floor(sortear() * limite);
  const um = <T>(lista: readonly T[]): T => lista[ate(lista.length)] as T;
  const contar = (nome: string, quantos = 1) => {
    contagem[nome] = (contagem[nome] ?? 0) + quantos;
  };
  const rastro: string[] = [];
  const violar = (motivo: string): never => {
    throw new Error(`semente ${semente}: ${motivo}\n${rastro.slice(-60).join("\n")}`);
  };

  const relogio = relogioControlado(instante("2026-01-01T12:00:00.000Z"));
  const agora = () => Date.parse(relogio.agora());
  const servidor = criarServidorEmMemoria({
    relogio,
    catalogo: CATALOGO,
    ler: lerTarefa,
    tamanhoDaPagina: 2,
  });

  let voos: Voo[] = [];
  const respostasAntigas: Voo[] = [];
  let redeBoa = false;
  let copia: Copia | null = null;
  let epocaDoServidor = 1;
  let proximoValor = 0;

  /** Recibos que o servidor já emitiu, por titular e operação. */
  const emitidos = new Map<string, Recibo>();
  /** Operações confirmadas ao cliente que mudaram dados, e que ainda deveriam estar lá. */
  const confirmadas = new Set<string>();
  /** Efeitos que uma restauração apagou. */
  const perdidas = new Set<string>();
  /**
   * O que o servidor tinha em cada ponto do diário, por titular e cursor. A cópia que está num
   * cursor reflete esse estado, mesmo que o servidor já tenha andado ou sido restaurado.
   */
  const estados = new Map<string, { efeitos: Set<string>; vivos: Set<string> }>();
  /** Quando cada operação nasceu, ou foi solta pela pessoa, no tempo de verdade. */
  const nascimento = new Map<string, number>();
  const envelopes = new Map<string, string>();
  const dono = new Map<string, string>();
  /** O que a pessoa tinha na tela quando mandou excluir. */
  const vistos = new Map<string, Campos>();
  /** Valores digitados que ainda têm de estar à vista, com o dono. */
  const vivos = new Map<string, string>();
  /** Por operação, o que a pessoa digitou ou escolheu mandar, campo a campo. */
  const escolhidos = new Map<string, Map<string, Valor>>();
  /** Qual pedido de criação da pessoa cada identificador representa. */
  const pedidoDe = new Map<string, number>();
  let pedidos = 0;

  const novoTexto = (titular: string) => `${titular}:${++proximoValor}`;
  const novoValor = (campo: string, titular: string) => {
    if (campo !== "due_on") return novoTexto(titular);
    const inicio = Date.UTC(PRIMEIRO_ANO[titular as "A" | "B"], 0, 1);
    return new Date(inicio + ++proximoValor * DIA).toISOString().slice(0, 10);
  };

  /** Quem viu estes valores os trocou, excluiu ou descartou: já podem sumir. */
  function superar(valores: Iterable<unknown>) {
    for (const valor of valores) if (eDigitado(valor)) vivos.delete(valor);
  }
  const digitados = (pendencia: Pendencia | { changes: Comando["changes"] }) =>
    Object.values("comando" in pendencia ? pendencia.comando.changes : pendencia.changes).map(
      (mudanca) => mudanca.next,
    );

  /** Se a própria pessoa escreveu aquele valor nas operações em que esta se apoia. */
  function escreveu(comando: Comando, campo: string, valor: Valor): boolean {
    for (let id = comando.after; id; ) {
      const anterior = JSON.parse(envelopes.get(id) ?? "null") as Comando | null;
      if (anterior?.changes[campo]?.next === valor) return true;
      id = anterior?.after ?? null;
    }
    return false;
  }

  /** Um comando por vez, para comparar o registro antes e depois de cada gravação. */
  function enviarConferindo(voo: Voo & { tipo: "enviar" }): RespostaDeEnvio {
    const { titular } = voo.instalacao;
    const { request_id } = voo.pedido;
    if (!redeBoa && sortear() < 0.03) {
      contar("lotes recusados por limite");
      return { contract: CONTRATO, request_id, error: { code: "limite", message: "Espere." } };
    }
    const results: Extract<RespostaDeEnvio, { results: unknown }>["results"] = [];
    let ultima: RespostaDeEnvio | undefined;
    for (const comando of voo.pedido.commands) {
      const sorte = redeBoa ? 1 : sortear();
      if (sorte < 0.04) {
        const code = um([
          "modulo_desativado",
          "modulo_desativado",
          "invalido",
          "invalido",
          "sem_permissao",
          "indisponivel",
          "limite",
        ]);
        contar(`recusas sem recibo ${code}`);
        results.push({ operation_id: comando.operation_id, error: { code, message: "Não." } });
        continue;
      }
      const antes = servidor.registros(titular).find((r) => r.entity_id === comando.entity_id);
      const efeitos = servidor.efeitos(titular).length;
      ultima = servidor.enviar(voo.token, structuredClone({ ...voo.pedido, commands: [comando] }));
      if (!("results" in ultima)) return ultima;
      results.push(...ultima.results);
      if (!antes || servidor.efeitos(titular).length === efeitos) continue;
      if (comando.command === "excluirTarefa") {
        const visto = vistos.get(comando.operation_id);
        for (const campo of visto ? CAMPOS : []) {
          const havia = antes.fields[campo] ?? null;
          if (havia !== (visto?.[campo] ?? null) && !escreveu(comando, campo, havia)) {
            violar(`exclusão apagou ${campo} que a pessoa não viu: ${havia}`);
          }
        }
        continue;
      }
      for (const [campo, { seen = null, next }] of Object.entries(comando.changes)) {
        const havia = antes.fields[campo] ?? null;
        if (havia !== seen && havia !== next) violar(`edição cobriu ${campo} não visto: ${havia}`);
      }
    }
    return {
      contract: CONTRATO,
      request_id,
      server_time: relogio.agora(),
      epoch: `${epocaDoServidor}`,
      results,
    };
  }

  function noServidor(voo: Voo) {
    let saida: RespostaDeEnvio | RespostaDeRecebimento;
    if (voo.tipo === "receber") {
      saida = servidor.receber(voo.token, structuredClone(voo.pedido));
    } else {
      // Sessão encerrada e época velha recusam o pedido inteiro, antes de qualquer comando.
      const sonda = servidor.enviar(voo.token, { ...voo.pedido, commands: [] });
      saida = "error" in sonda ? sonda : enviarConferindo(voo);
    }
    if ("results" in saida) {
      for (const item of saida.results) {
        if ("receipt" in item) {
          emitidos.set(`${voo.instalacao.titular} ${item.operation_id}`, item.receipt);
        }
      }
    }
    return structuredClone(saida);
  }

  /** A primeira violação vista onde o motor a engoliria. */
  let violacao: Error | null = null;
  function anotando<T>(conferencia: () => T): T {
    try {
      return conferencia();
    } catch (erro) {
      violacao ??= erro as Error;
      throw erro;
    }
  }

  /** O servidor responde. Da última página, guarda o que ele tinha naquele ponto do diário. */
  function calcular(voo: Voo) {
    const resposta = noServidor(voo);
    voo.resposta = resposta;
    if (!("status" in resposta) || resposta.status !== "ok") return;
    if (resposta.snapshot || resposta.has_more) return;
    const { titular } = voo.instalacao;
    estados.set(`${titular} ${resposta.cursor}`, {
      efeitos: new Set(servidor.efeitos(titular)),
      vivos: new Set(servidor.registros(titular).map((r) => r.entity_id)),
    });
  }

  function transporteDe(instalacao: Instalacao, processo: Processo): Transporte {
    const { token, titular } = instalacao;
    const direto = transporteEmMemoria(servidor, token, titular);

    function voar(chamada: Chamada) {
      if (!processo.vivo) return Promise.reject(new Error("processo morto"));
      // O motor trata todo erro do transporte como falta de rede: a violação fica anotada.
      anotando(() => chamada.tipo === "enviar" && conferirEnvio(instalacao, chamada.pedido));
      const voo = { ...chamada, instalacao, token, idade: 0 } as Voo;
      if (redeBoa) {
        anotando(() => calcular(voo));
        return Promise.resolve(voo.resposta) as Promise<never>;
      }
      return new Promise<never>((entregar, falhar) => {
        voos.push({ ...voo, entregar, falhar });
      });
    }

    return {
      titular: direto.titular,
      enviar: (pedido) => voar({ tipo: "enviar", pedido }),
      receber: (pedido) => voar({ tipo: "receber", pedido }),
    };
  }

  function conferirEnvio(instalacao: Instalacao, pedido: PedidoDeEnvio) {
    for (const comando of pedido.commands) {
      if (dono.get(comando.operation_id) !== instalacao.titular) {
        violar(`comando de ${dono.get(comando.operation_id)} saiu por ${instalacao.titular}`);
      }
      for (const [campo, { next }] of Object.entries(comando.changes)) {
        const escolhido = escolhidos.get(comando.operation_id);
        if (!escolhido?.has(campo) || escolhido.get(campo) !== next) {
          violar(`${instalacao.nome} manda ${campo}=${next}, que a pessoa não escolheu`);
        }
      }
      const idade = agora() - (nascimento.get(comando.operation_id) ?? agora());
      if (idade > PRAZO + VENCE) {
        violar(`comando parado há ${Math.floor(idade / DIA)} dias saiu sozinho`);
      }
    }
    contar("lotes enviados");
  }

  function matar(instalacao: Instalacao) {
    if (instalacao.processos.length === 0) return;
    for (const processo of instalacao.processos) processo.vivo = false;
    instalacao.processos = [];
    instalacao.quedaEm = 0;
    instalacao.telas = [];
    instalacao.cartoes = [];
    for (const voo of voos) {
      if (voo.instalacao !== instalacao) continue;
      voo.falhar?.(new Error("processo morto"));
      voo.entregar = null;
      voo.falhar = null;
    }
    voos = voos.filter((voo) => voo.entregar || voo.resposta === undefined);
  }

  /** O registro sobre o qual a pessoa está decidindo agora. */
  let escolhida: { instalacao: Instalacao; entityId: string; atual: Campos | null } | null = null;

  /** Resposta atrasada não pode fazer a cópia andar para trás. */
  function conferirCopia(instalacao: Instalacao, registros: RegistroLocal[], marcos: Marcos) {
    const { nome, copia } = instalacao;
    const epoca = Number(marcos.epoca ?? 0);
    if (epoca < copia.epoca) violar(`${nome} voltou para uma época anterior`);
    if (epoca > copia.epoca || marcos.restaurando) {
      copia.epoca = epoca;
      copia.versoes = new Map();
      copia.sumidos = new Set();
      if (marcos.restaurando) return;
    }
    const agora_ = new Map(registros.map((r) => [r.entity_id, r.version]));
    for (const [id, versao] of agora_) {
      if (copia.sumidos.has(id)) violar(`${nome} trouxe de volta um registro excluído`);
      if (versao < (copia.versoes.get(id) ?? 0)) violar(`${nome} voltou a uma versão anterior`);
    }
    for (const id of copia.versoes.keys()) if (!agora_.has(id)) copia.sumidos.add(id);
    copia.versoes = agora_;
  }

  /** Compara o armazém com o que havia antes da gravação e cobra o que sumiu ou mudou. */
  function observar(
    instalacao: Instalacao,
    fila: Pendencia[],
    registros: RegistroLocal[],
    marcos: Marcos,
  ) {
    const { titular, antes, nome } = instalacao;
    conferirCopia(instalacao, registros, marcos);
    const depois = new Map(fila.map((p) => [p.comando.operation_id, structuredClone(p)]));
    const escolheu = (p: Pendencia) =>
      escolhida?.instalacao === instalacao && escolhida.entityId === p.comando.entity_id;

    for (const [operacao, pendencia] of antes) {
      if (depois.has(operacao) || escolheu(pendencia)) continue;
      const chave = `${titular} ${operacao}`;
      if (pendencia.estado === "recebido") {
        // Saiu porque a cópia alcançou: o efeito está no servidor. A exceção é a restauração que
        // o cliente ainda não descobriu, em que a página respondida antes chega depois.
        if (servidor.efeitos(titular).includes(operacao)) {
          conferirAlcance(instalacao, pendencia, registros, marcos.cursor);
          continue;
        }
        if (!perdidas.has(chave) || marcos.epoca === `${epocaDoServidor}`) {
          violar(`${nome} aposentou ${operacao}, que o servidor não tem`);
        }
        // Mesmo levado pela restauração, a página que o aposentou tinha de tê-lo trazido.
        conferirAlcance(instalacao, pendencia, registros, marcos.cursor);
        superar(digitados(pendencia));
        continue;
      }
      // Sem escolha, só uma exclusão sai, e só quando o servidor disse que o registro não existe.
      const semTexto = Object.keys(pendencia.comando.changes).length === 0;
      if (semTexto && disseQueNaoExiste(titular, pendencia.comando.entity_id, antes, depois)) {
        continue;
      }
      violar(`${nome} perdeu ${operacao} em ${pendencia.estado} sem escolha`);
    }

    for (const [operacao, pendencia] of depois) {
      const { command, entity_id } = pendencia.comando;
      const envelope = JSON.stringify(pendencia.comando);
      if (!envelopes.has(operacao)) {
        envelopes.set(operacao, envelope);
        nascimento.set(operacao, agora());
        dono.set(operacao, titular);
        contar("comandos criados");
        if (command === "criarTarefa") {
          // Criação que nasce de uma escolha é o mesmo pedido da que ela substitui.
          const anterior = escolheu(pendencia) ? undefined : pedidoDe.get(entity_id);
          const escolhido = escolhida ? pedidoDe.get(escolhida.entityId) : undefined;
          pedidoDe.set(entity_id, anterior ?? escolhido ?? ++pedidos);
        }
      } else if (envelopes.get(operacao) !== envelope) {
        violar(`o envelope de ${operacao} mudou depois de criado`);
      }
      if (dono.get(operacao) !== titular) violar(`${operacao} apareceu em outra conta`);
      // O que a pessoa soltou ou refez: ela viu o outro lado agora, e o prazo volta a contar.
      if (escolheu(pendencia) && pendencia.estado === "pendente") {
        nascimento.set(operacao, agora());
        if (command === "excluirTarefa" && escolhida?.atual) vistos.set(operacao, escolhida.atual);
      }
      if (pendencia.estado === antes.get(operacao)?.estado) continue;
      if (pendencia.estado === "defeito") violar(`${operacao} virou defeito`);
      if (pendencia.estado !== "pendente") contar(`estado ${pendencia.estado}`);
      else if (antes.get(operacao)?.estado === "recebido") contar("recebido que voltou a pendente");
      if (pendencia.estado !== "recebido") continue;
      const recibo = emitidos.get(`${titular} ${operacao}`);
      if (recibo?.result !== "applied") violar(`${operacao} confirmada sem recibo aplicado`);
      else if (recibo.change_number !== null) {
        // Uma resposta anterior à restauração pode chegar depois dela.
        const chave = `${titular} ${operacao}`;
        if (!perdidas.has(chave) || servidor.efeitos(titular).includes(operacao)) {
          confirmadas.add(chave);
        }
      }
    }
    instalacao.antes = depois;

    const valores = [
      ...registros.flatMap((r) => Object.values(r.fields)),
      ...fila.flatMap((p) => digitados(p)),
    ];
    for (const valor of valores) {
      if (eDigitado(valor) && donoDe(valor) !== titular) {
        violar(`${nome} tem valor de outra conta: ${valor}`);
      }
    }
  }

  /**
   * O confirmado só sai da fila quando o ponto do diário em que a cópia está já o trazia, e a
   * cópia ficou com ele, ou o registro não existia mais nesse ponto. Não basta uma resposta ter
   * chegado ao aparelho: conta a que ele aplicou.
   */
  function conferirAlcance(
    { nome, titular }: Instalacao,
    { comando, recibo }: Pendencia,
    registros: RegistroLocal[],
    cursor: string | null,
  ) {
    const { command, entity_id, operation_id } = comando;
    const estado = estados.get(`${titular} ${cursor}`);
    const local = registros.find((r) => r.entity_id === entity_id);
    const alcancou =
      estado?.efeitos.has(operation_id) &&
      (command === "excluirTarefa"
        ? !local
        : local
          ? local.version >= (recibo?.version ?? 0)
          : !estado.vivos.has(entity_id));
    if (!alcancou)
      violar(`${nome} tirou da tela ${comando.operation_id}, já confirmada, sem lê-la`);
  }

  /** Nesta gravação, um recibo de "não encontrado" do mesmo registro foi aplicado. */
  function disseQueNaoExiste(
    titular: string,
    entityId: string,
    antes: Map<string, Pendencia>,
    depois: Map<string, Pendencia>,
  ) {
    return [...antes.values()].some(({ comando, estado }) => {
      const { operation_id } = comando;
      return (
        comando.entity_id === entityId &&
        estado === "pendente" &&
        emitidos.get(`${titular} ${operation_id}`)?.code === "nao_encontrado" &&
        depois.get(operation_id)?.estado !== "pendente"
      );
    });
  }

  const instalacoes: Instalacao[] = [];

  /** Cada texto digitado está no servidor ou numa pendência de algum aparelho do dono. */
  function aVista(titular: string): Set<unknown> {
    const vista = new Set<unknown>(
      servidor.registros(titular).flatMap((registro) => Object.values(registro.fields)),
    );
    for (const instalacao of instalacoes) {
      if (instalacao.titular !== titular) continue;
      for (const pendencia of instalacao.antes.values()) {
        for (const valor of digitados(pendencia)) vista.add(valor);
      }
    }
    return vista;
  }

  /** Um pedido de criação tem no máximo um registro vivo, contando o que ainda pode chegar. */
  function conferirDuplicados(titular: string) {
    const porPedido = new Map<number, Set<string>>();
    const contar_ = (entityId: string) => {
      const pedido = pedidoDe.get(entityId);
      if (pedido === undefined) return;
      const ids = porPedido.get(pedido) ?? new Set();
      porPedido.set(pedido, ids.add(entityId));
      if (ids.size > 1) violar(`um pedido de ${titular} virou duas coisas: ${[...ids].join(" ")}`);
    };
    for (const registro of servidor.registros(titular)) contar_(registro.entity_id);
    for (const instalacao of instalacoes) {
      if (instalacao.titular !== titular) continue;
      for (const { comando, estado, recibo } of instalacao.antes.values()) {
        if (comando.command !== "criarTarefa" || estado === "rascunho") continue;
        if (recibo?.result !== "rejected") contar_(comando.entity_id);
      }
    }
  }

  /** Depois de cada passo. */
  function conferir() {
    if (violacao) throw violacao;
    for (const titular of ["A", "B"]) {
      const efeitos = servidor.efeitos(titular);
      if (new Set(efeitos).size !== efeitos.length) violar(`${titular} tem efeito repetido`);
      conferirDuplicados(titular);
      const vista = aVista(titular);
      for (const [texto, deQuem] of vivos) {
        if (deQuem === titular && !vista.has(texto)) violar(`o texto ${texto} sumiu da vista`);
      }
    }
  }

  /** A tela lida de dentro da gravação: não conta como outra, nem mexe no sorteio. */
  function telaDe({ titular, relogio: doAparelho }: Instalacao, tx: Transacao): Visao {
    let visao: Visao | undefined;
    const leitor = criarMotor({
      armazem: {
        titular,
        transacao: (trabalho) => {
          const lido = trabalho(tx);
          visao = lido as Visao;
          return Promise.resolve(lido);
        },
      },
      transporte: transporteEmMemoria(servidor, "", titular),
      relogio: doAparelho,
      ids: geradorRepetivel(doAparelho, 0),
      catalogo: CATALOGO,
    });
    void leitor.visao();
    return visao as Visao;
  }

  /**
   * O confirmado que a cópia ainda não trouxe continua na tela: campo a campo, e a exclusão
   * confirmada não devolve o registro.
   */
  function conferirTela(instalacao: Instalacao, tx: Transacao) {
    const fila = tx.fila();
    const { registros } = telaDe(instalacao, tx);
    for (const [posicao, { comando, estado, recibo }] of fila.entries()) {
      const { command, entity_id, operation_id, changes } = comando;
      if (estado !== "recebido") continue;
      const copia = tx.registro(entity_id);
      if (copia && copia.version >= (recibo?.version ?? 0)) continue;
      const naTela = registros.find((r) => r.entity_id === entity_id);
      if (command === "excluirTarefa") {
        if (naTela) violar(`${instalacao.nome} trouxe à tela o excluído por ${operation_id}`);
        continue;
      }
      if (!copia && command !== "criarTarefa") continue;
      // O que veio depois na fila, do mesmo registro, cobre o que veio antes.
      const daqui = fila
        .slice(posicao)
        .filter((p) => p.comando.entity_id === entity_id && p.estado !== "rascunho");
      if (daqui.some((p) => p.comando.command === "excluirTarefa")) continue;
      for (const campo of Object.keys(changes)) {
        const ultima = daqui.findLast((p) => campo in p.comando.changes);
        if (naTela?.fields[campo] !== ultima?.comando.changes[campo]?.next) {
          violar(`${instalacao.nome} escondeu da tela o confirmado ${operation_id}, ${campo}`);
        }
      }
    }
  }

  function abrir(instalacao: Instalacao): Processo {
    const processo = { vivo: true } as Processo;
    const armazem: Armazem = {
      titular: instalacao.titular,
      transacao(trabalho) {
        if (!processo.vivo) return Promise.reject(new Error("processo morto"));
        return instalacao.armazem.transacao((tx) => {
          const resultado = trabalho(tx);
          if (instalacao.quedaEm > 0 && --instalacao.quedaEm === 0) {
            contar("quedas antes de gravar");
            matar(instalacao);
            throw new Error("queda");
          }
          anotando(() => observar(instalacao, tx.fila(), tx.registros(), tx.marcos()));
          anotando(() => conferirTela(instalacao, tx));
          return resultado;
        });
      },
    };
    processo.motor = criarMotor({
      armazem,
      transporte: transporteDe(instalacao, processo),
      relogio: instalacao.relogio,
      ids: geradorRepetivel(relogio, ate(2 ** 31)),
      catalogo: CATALOGO,
    });
    instalacao.processos.push(processo);
    return processo;
  }

  const doAgora = (instalacao: Instalacao) => instalacao.processos.at(-1) ?? abrir(instalacao);

  /** Motor novo sobre o mesmo armazém. O antigo nem sempre é encerrado, e nunca é morto. */
  function trocarMotor(instalacao: Instalacao) {
    const anterior = instalacao.processos.at(-1);
    if (anterior && sortear() < 0.5) {
      anterior.motor.encerrar();
      contar("motores encerrados");
    } else if (anterior) contar("motores deixados para trás");
    instalacao.telas = [];
    instalacao.cartoes = [];
    abrir(instalacao);
  }

  function instalar(nome: string, aparelho: "mac" | "web", titular: string): Instalacao {
    let desvio = 0;
    const doAparelho: RelogioControlado = {
      agora: () => instante(new Date(agora() + desvio).toISOString()),
      avancar: (milissegundos) => {
        desvio += milissegundos;
      },
    };
    const instalacao: Instalacao = {
      nome,
      aparelho,
      titular,
      armazem: armazemEmMemoria(titular),
      relogio: doAparelho,
      token: servidor.abrirSessao(titular, aparelho),
      processos: [],
      quedaEm: 0,
      instavel: null,
      antes: new Map(),
      copia: { epoca: 0, versoes: new Map(), sumidos: new Set() },
      telas: [],
      cartoes: [],
    };
    instalacoes.push(instalacao);
    return instalacao;
  }

  const macA = instalar("mac-A", "mac", "A");
  const macB = instalar("mac-B", "mac", "B");
  const webA = instalar("web-A", "web", "A");
  let noMac = macA;

  const idsDaWeb = geradorRepetivel(relogio, semente);

  /** A web de verdade não tem fila: grava direto, por cima do que houver no servidor. */
  function mudarPelaWeb() {
    const registro = [...servidor.registros("A")].sort((a, b) =>
      a.entity_id.localeCompare(b.entity_id),
    )[0];
    if (!registro) return;
    const token = servidor.abrirSessao("A", "web");
    const situacao = servidor.receber(token, {
      contract: CONTRATO,
      request_id: idsDaWeb.novo(),
      cursor: null,
    });
    if (!("epoch" in situacao)) return;
    const campo = um(CAMPOS);
    const next = novoValor(campo, "A");
    servidor.enviar(token, {
      contract: CONTRATO,
      request_id: idsDaWeb.novo(),
      epoch: situacao.epoch,
      commands: [
        {
          contract: CONTRATO,
          command: "editarTarefa",
          operation_id: idsDaWeb.novo(),
          entity_id: registro.entity_id,
          observed_version: registro.version,
          after: null,
          changes: { [campo]: { seen: registro.fields[campo] ?? null, next } },
          created_at: relogio.agora(),
        },
      ],
    });
    superar([registro.fields[campo]]);
    if (eDigitado(next)) vivos.set(next, "A");
    contar("mudanças diretas pela web");
    rastro.push(`web grava direto em ${registro.entity_id.slice(-4)} ${campo}=${next}`);
  }

  const assentar = () => new Promise<void>((pronto) => setImmediate(pronto));
  const ler = (instalacao: Instalacao) =>
    instalacao.armazem.transacao((tx) => ({ fila: tx.fila(), registros: tx.registros() }));

  function sincronizar(instalacao: Instalacao) {
    const atual = doAgora(instalacao);
    // Uma tela esquecida ainda pode chamar o motor anterior.
    const { motor } = sortear() < 0.1 ? um(instalacao.processos) : atual;
    void motor.sincronizar().catch(() => undefined);
  }

  /** As pendências que o aparelho tem daquele registro. */
  const naFila = (instalacao: Instalacao, entityId: string) =>
    [...instalacao.antes.values()].filter((p) => p.comando.entity_id === entityId);

  async function criar(instalacao: Instalacao, motor: Motor) {
    const changes: Campos = {
      title: novoTexto(instalacao.titular),
      description: sortear() < 0.4 ? novoTexto(instalacao.titular) : "",
      due_on: sortear() < 0.3 ? novoValor("due_on", instalacao.titular) : null,
    };
    const { operationId } = await motor.registrar({ command: "criarTarefa", changes });
    if (operationId) escolhidos.set(operationId, new Map(Object.entries(changes)));
    for (const valor of Object.values(changes)) {
      if (eDigitado(valor)) vivos.set(valor, instalacao.titular);
    }
    rastro.push(`${instalacao.nome} cria ${changes.title}`);
  }

  async function agir(instalacao: Instalacao) {
    const { motor } = doAgora(instalacao);
    const { registros } = await motor.visao();
    // Um formulário aberto há tempo, ou a tela de agora.
    const antiga =
      instalacao.telas.length > 0 && sortear() < 0.3
        ? instalacao.telas.splice(ate(instalacao.telas.length), 1)[0]
        : undefined;
    // Metade das ações cai no mesmo registro: a disputa é onde o protocolo erra.
    const disputado = [...registros].sort((a, b) => a.entity_id.localeCompare(b.entity_id))[0];
    const alvo =
      antiga ??
      (disputado && sortear() < 0.5 ? disputado : registros.length ? um(registros) : undefined);
    const sorte = sortear();
    if (!alvo || (!antiga && sorte < 0.2)) return criar(instalacao, motor);
    if (!antiga && sorte < 0.27) {
      instalacao.telas.push(structuredClone(alvo));
      if (instalacao.telas.length > 3) instalacao.telas.shift();
      contar("telas deixadas abertas");
      return;
    }

    const entityId = alvo.entity_id;
    const { titular, nome } = instalacao;
    // Excluir por cima do que ainda não teve resposta é o caso mais perigoso.
    const corte = registros.some((r) => r.entity_id === entityId && r.situacao !== "em_dia")
      ? 0.68
      : 0.86;
    const velha = antiga ? " pela tela antiga" : "";
    if (antiga) contar("ações por tela antiga");
    if (sorte < corte) {
      const changes: Campos = um<() => Campos>([
        () => ({ title: novoTexto(titular) }),
        ...CAMPOS.map((campo) => () => ({ [campo]: novoValor(campo, titular) })),
        () => ({ title: novoTexto(titular), description: novoTexto(titular) }),
        () => ({ due_on: null }),
        // A regra recusa: vai para correção.
        () => ({ title: `${novoTexto(titular)}-${"x".repeat(200)}` }),
      ])();
      // O formulário manda todos os campos, com o que mostrava nos que a pessoa não mexeu.
      const formulario = sortear() < 0.5 ? { ...alvo.fields, ...changes } : changes;
      const { operationId } = await motor.registrar({
        command: "editarTarefa",
        entityId,
        changes: formulario,
        visto: alvo,
      });
      if (operationId) {
        const mudou = Object.entries(changes).filter(
          ([campo, valor]) => (alvo.fields[campo] ?? null) !== valor,
        );
        escolhidos.set(operationId, new Map(mudou));
        // A escrita troca só o que a tela mostrava: o que ela não mostrou, a pessoa não trocou.
        superar(mudou.map(([campo]) => alvo.fields[campo]));
        for (const [, valor] of mudou) if (eDigitado(valor)) vivos.set(valor, titular);
      }
      rastro.push(`${nome} edita ${entityId.slice(-4)} ${JSON.stringify(changes)}${velha}`);
    } else {
      const { operationId } = await motor.registrar({
        command: "excluirTarefa",
        entityId,
        visto: alvo,
      });
      if (operationId) {
        escolhidos.set(operationId, new Map());
        vistos.set(operationId, alvo.fields);
        superar(Object.values(alvo.fields));
      }
      rastro.push(`${nome} exclui ${entityId.slice(-4)}${velha}`);
    }
  }

  /** O cartão fresco não mostra valor mais velho que o que o servidor contou ao recusar. */
  async function conferirCartao(instalacao: Instalacao, entityId: string, atual: OutroLado) {
    const marcos = await instalacao.armazem.transacao((tx) => tx.marcos());
    const contados = naFila(instalacao, entityId)
      .filter((p) => p.epocaDoRecibo === marcos.epoca && p.estado !== "rascunho")
      .flatMap((p) => (p.recibo?.version ? [p.recibo] : []))
      .filter((recibo) => (recibo.version ?? 0) > atual.version)
      .sort((a, b) => (a.version ?? 0) - (b.version ?? 0));
    const mais = contados.at(-1);
    for (const { field, current } of mais?.conflicts ?? []) {
      if (current !== undefined && atual.fields[field] !== current) {
        violar(`o cartão mostra ${field}=${atual.fields[field]}, e o servidor contou ${current}`);
      }
    }
  }

  async function escolher(instalacao: Instalacao, firme = false): Promise<void> {
    const { motor } = doAgora(instalacao);
    const { pendencias } = await motor.visao();
    const presas = pendencias.filter((p) => SEGURAM.includes(p.estado));
    if (presas.length === 0) return;
    const antigo =
      !firme && instalacao.cartoes.length > 0 && sortear() < 0.35
        ? instalacao.cartoes.splice(ate(instalacao.cartoes.length), 1)[0]
        : undefined;
    const entityId = antigo?.entityId ?? um(presas).entityId;
    const doRegistro = presas.filter((p) => p.entityId === entityId);
    const atual = antigo ? antigo.atual : (doRegistro[0]?.atual ?? null);
    if (!antigo && !firme && sortear() < 0.2) {
      instalacao.cartoes.push({ entityId, atual });
      if (instalacao.cartoes.length > 3) instalacao.cartoes.shift();
      contar("cartões deixados abertos");
      return;
    }

    const soRascunho = doRegistro[0]?.estado === "rascunho";
    const usado =
      doRegistro[0]?.command === "criarTarefa" && doRegistro[0].recibo?.code === "invalido";
    const longa = naFila(instalacao, entityId).some((p) =>
      String(p.comando.changes.title?.next).includes("-xxx"),
    );
    if (!antigo && atual) await conferirCartao(instalacao, entityId, atual);
    const tipo =
      soRascunho || sortear() < 0.3
        ? "descartar"
        : usado && !longa && sortear() < 0.7
          ? "enviar_como_nova"
          : "enviar";
    const correcoes =
      longa && tipo !== "descartar" ? { title: novoTexto(instalacao.titular) } : null;
    const escolha: Escolha =
      tipo === "descartar" ? { tipo } : { tipo, visto: atual, ...(correcoes ? { correcoes } : {}) };
    const anteriores = naFila(instalacao, entityId);
    const jaHavia = new Set(instalacao.antes.keys());
    rastro.push(`${instalacao.nome} escolhe ${tipo} ${entityId.slice(-4)}`);
    escolhida = { instalacao, entityId, atual: atual?.fields ?? null };
    try {
      await motor.resolver(entityId, escolha);
      contar(`escolha ${tipo}`);
      if (antigo) contar("escolhas por cartão antigo");
    } catch (erro) {
      const { message } = erro as Error;
      if (!RECUSAS_ESPERADAS.some((trecho) => message.includes(trecho))) throw erro;
      contar("escolhas que pediram para olhar de novo");
      return;
    } finally {
      escolhida = null;
    }
    conferirEscolha(instalacao, entityId, escolha, anteriores, jaHavia);
  }

  /** O que a escolha podia tirar e mandar, e o que passa a poder sumir por causa dela. */
  function conferirEscolha(
    instalacao: Instalacao,
    entityId: string,
    escolha: Escolha,
    anteriores: Pendencia[],
    jaHavia: Set<string>,
  ) {
    const depois = naFila(instalacao, entityId);
    const restam = new Set(depois.map((p) => p.comando.operation_id));
    const enfileiradas = anteriores.filter((p) => p.estado !== "rascunho");
    const presaEm = enfileiradas.findIndex((p) => SEGURAM.includes(p.estado));
    const presas = presaEm < 0 ? [] : enfileiradas.slice(presaEm);
    // O que veio antes do que está preso, e o que já foi confirmado, a escolha não toca.
    const alheias = enfileiradas.filter((p) => !presas.includes(p) || p.estado === "recebido");
    for (const { comando } of alheias) {
      if (!restam.has(comando.operation_id)) {
        violar(`a escolha levou ${comando.operation_id}, que não estava presa`);
      }
    }
    const soltas = presas.filter((p) => p.estado !== "recebido");

    if (escolha.tipo === "descartar") {
      // Descartar é da pessoa: o que ela descartou pode sumir.
      const sairam = anteriores.filter((p) => !restam.has(p.comando.operation_id));
      for (const pendencia of sairam) superar(digitados(pendencia));
      return;
    }

    const { visto, correcoes = {} } = escolha;
    const exclui = soltas.some((p) => p.comando.command === "excluirTarefa");
    // O que ela escolheu mandar: o das presas, na ordem, e as correções.
    const querido = new Map<string, Valor>();
    /** Campos cujo valor atual veio do formulário de criação, e não de uma edição. */
    const emBrancoDaCriacao = new Set<string>();
    for (const { comando } of soltas) {
      for (const [campo, valor] of escolhidos.get(comando.operation_id) ?? []) {
        // Valor que perdeu para outro, na própria fila, sai de cena quando ela manda enviar.
        if (querido.get(campo) !== valor) superar([querido.get(campo)]);
        querido.set(campo, valor);
        if (comando.command === "criarTarefa") emBrancoDaCriacao.add(campo);
        else emBrancoDaCriacao.delete(campo);
      }
    }
    for (const [campo, valor] of Object.entries(correcoes)) {
      emBrancoDaCriacao.delete(campo);
      superar([querido.get(campo)]);
      querido.set(campo, valor);
      if (eDigitado(valor)) vivos.set(valor, instalacao.titular);
    }
    // Ela viu o outro lado e mandou o dela por cima.
    const trocados = exclui ? CAMPOS : [...querido.keys()];
    superar(trocados.map((campo) => visto?.fields[campo]));
    if (exclui) superar(soltas.flatMap((p) => digitados(p)));

    // "Enviar como nova" enfileira em outro identificador: vale a fila inteira.
    const fontesUsadas = new Set<string>();
    for (const { comando } of instalacao.antes.values()) {
      if (jaHavia.has(comando.operation_id)) continue;
      // O que a criação deixou em branco não é escolha contra o que o servidor já tem.
      const vale = [...querido].filter(
        ([campo, valor]) =>
          comando.command === "criarTarefa" ||
          !emBrancoDaCriacao.has(campo) ||
          (valor !== "" && valor !== null),
      );
      // Ao refazer uma criação sem cópia, cada ação preserva seus próprios valores.
      // Correções substituem o campo na criação e nas ações seguintes.
      const criacao = soltas.find((p) => p.comando.command === "criarTarefa");
      if (!visto && criacao && comando.command === "criarTarefa") {
        const valores = new Map(escolhidos.get(criacao.comando.operation_id));
        for (const [campo, valor] of Object.entries(correcoes)) valores.set(campo, valor);
        escolhidos.set(comando.operation_id, valores);
      } else if (!visto && criacao) {
        const fonte = soltas.find((p) => p.comando.command === comando.command &&
          !fontesUsadas.has(p.comando.operation_id));
        if (fonte) fontesUsadas.add(fonte.comando.operation_id);
        const valores = new Map(fonte ? escolhidos.get(fonte.comando.operation_id) : []);
        for (const campo of Object.keys(correcoes)) valores.delete(campo);
        escolhidos.set(comando.operation_id, valores);
      } else {
        escolhidos.set(comando.operation_id, new Map(vale));
      }
    }
  }

  function tempo(milissegundos: number) {
    relogio.avancar(milissegundos);
    for (const voo of voos) voo.idade += milissegundos;
    const vencidos = voos.filter((voo) => voo.idade >= VENCE);
    voos = voos.filter((voo) => voo.idade < VENCE);
    for (const voo of vencidos) voo.falhar?.(new Error("sem resposta"));
  }

  async function rede() {
    if (voos.length === 0) return;
    const posicao = ate(voos.length);
    const voo = voos[posicao] as Voo;
    const sorte = sortear();
    const sair = () => voos.splice(voos.indexOf(voo), 1);

    if (voo.resposta === undefined) {
      if (sorte < 0.12) {
        sair();
        voo.falhar?.(new Error("pedido perdido"));
        contar("pedidos perdidos");
        rastro.push(`${voo.instalacao.nome} perde o pedido`);
        return;
      }
      calcular(voo);
      if (sorte < 0.22) {
        noServidor(voo);
        contar("pedidos repetidos");
      }
      if (!voo.entregar) {
        sair();
        contar("pedidos que chegaram depois da queda");
      }
      rastro.push(`servidor recebe de ${voo.instalacao.nome} (${voo.tipo})`);
      return;
    }
    sair();
    if (sorte < (voo.instalacao.instavel === voo.tipo ? 0.8 : 0.14)) {
      voo.falhar?.(new Error("resposta perdida"));
      contar("respostas perdidas");
      rastro.push(`${voo.instalacao.nome} perde a resposta`);
      return;
    }
    if (sorte < 0.2 && respostasAntigas.length > 0) {
      const antiga = um(respostasAntigas);
      voo.entregar?.(antiga.resposta as never);
      contar("respostas antigas no lugar da nova");
      rastro.push(`${voo.instalacao.nome} recebe resposta antiga`);
      return;
    }
    voo.entregar?.(voo.resposta as never);
    respostasAntigas.push(voo);
    if (respostasAntigas.length > 10) respostasAntigas.shift();
    rastro.push(`${voo.instalacao.nome} recebe a resposta (${voo.tipo})`);
  }

  function restaurar() {
    if (!copia) return;
    const havia = ["A", "B"].flatMap((t) => servidor.efeitos(t).map((o) => `${t} ${o}`));
    servidor.restaurar(copia);
    epocaDoServidor++;
    for (const voo of voos) {
      if (voo.resposta === undefined) voo.falhar?.(new Error("servidor restaurado"));
    }
    voos = voos.filter((voo) => voo.resposta !== undefined);
    const restaram = new Map(["A", "B"].map((t) => [t, new Set(servidor.efeitos(t))]));
    for (const chave of havia) {
      const [titular = "", operacao = ""] = chave.split(" ");
      if (restaram.get(titular)?.has(operacao)) continue;
      perdidas.add(chave);
      confirmadas.delete(chave);
    }
    // O que só o servidor guardava e a restauração levou: a perda conhecida, que PR-05 mede.
    for (const titular of ["A", "B"]) {
      const vista = aVista(titular);
      for (const [texto, deQuem] of vivos) {
        if (deQuem === titular && !vista.has(texto)) vivos.delete(texto);
      }
    }
    contar("restaurações");
    rastro.push("servidor restaurado");
  }

  for (const instalacao of instalacoes) {
    redeBoa = true;
    await abrir(instalacao).motor.sincronizar();
    redeBoa = false;
  }

  const ativas = () => [noMac, webA];

  for (let passo = 0; passo < passos; passo++) {
    if (sortear() < 0.04) {
      const instalacao = um(ativas());
      instalacao.instavel = instalacao.instavel ? null : um(["enviar", "receber"] as const);
    }
    const sorte = sortear();
    try {
      if (sortear() < 0.08) mudarPelaWeb();
      if (sorte < 0.22) await agir(um(ativas()));
      else if (sorte < 0.36) sincronizar(um(ativas()));
      else if (sorte < 0.69) await rede();
      else if (sorte < 0.77) await escolher(um(ativas()));
      else if (sorte < 0.8) tempo(1000 * (1 + ate(120)));
      else if (sorte < 0.813) {
        // Saltos longos são raros: se quase tudo vencer o prazo, o resto não é exercitado.
        const dias = um([1, 1, 1, 5, 20, 45, 61, 95]);
        tempo(dias * DIA);
        rastro.push(`passam ${dias} dias`);
      } else if (sorte < 0.82) sincronizar(um(ativas()));
      else if (sorte < 0.85 && sortear() < 0.2) {
        const instalacao = um(instalacoes);
        const desvio = um([-400, -90, -1, 1, 90, 400]);
        instalacao.relogio.avancar(desvio * DIA);
        contar("relógio do aparelho mexido");
        rastro.push(`relógio de ${instalacao.nome} anda ${desvio} dias`);
      } else if (sorte < 0.85) await rede();
      else if (sorte < 0.87) {
        const instalacao = um(ativas());
        matar(instalacao);
        contar("processos fechados");
        rastro.push(`${instalacao.nome} fecha`);
      } else if (sorte < 0.89) {
        const instalacao = um(ativas());
        if (instalacao.processos.length > 0) instalacao.quedaEm = 1 + ate(4);
      } else if (sorte < 0.905) {
        const instalacao = um(ativas());
        trocarMotor(instalacao);
        rastro.push(`${instalacao.nome} troca de motor`);
      } else if (sorte < 0.92) {
        servidor.limpar();
        contar("limpezas do servidor");
        rastro.push("servidor limpa o que venceu");
      } else if (sorte < 0.935) {
        copia = servidor.copiar();
        rastro.push("cópia do servidor");
      } else if (sorte < 0.948) restaurar();
      else if (sorte < 0.965) {
        const instalacao = um(ativas());
        servidor.revogarSessao(instalacao.token);
        contar("sessões revogadas");
        rastro.push(`sessão de ${instalacao.nome} revogada`);
      } else if (sorte < 0.98) {
        const instalacao = um(ativas());
        instalacao.token = servidor.abrirSessao(instalacao.titular, instalacao.aparelho);
        trocarMotor(instalacao);
        rastro.push(`${instalacao.nome} entra de novo`);
      } else {
        // Sai uma conta do Mac e entra a outra. O motor de quem saiu nem sempre é encerrado.
        const saiu = noMac.processos.at(-1);
        if (saiu && sortear() < 0.5) {
          saiu.motor.encerrar();
          contar("motores encerrados");
        }
        if (sortear() < 0.5) servidor.revogarSessao(noMac.token);
        noMac.telas = [];
        noMac.cartoes = [];
        noMac = noMac === macA ? macB : macA;
        noMac.token = servidor.abrirSessao(noMac.titular, "mac");
        trocarMotor(noMac);
        contar("trocas de conta");
        rastro.push(`Mac passa para ${noMac.titular}`);
      }
    } catch (erro) {
      // Violação achada no meio de uma ação sobe como está.
      if ((erro as Error).message.startsWith(`semente ${semente}:`)) throw erro;
      if (!["queda", "processo morto"].includes((erro as Error).message)) {
        violar(`erro inesperado: ${(erro as Error).stack}`);
      }
    }
    await assentar();
    conferir();
  }

  // Fim da história: rede boa, todos entram e a pessoa decide o que ficou esperando.
  for (const instalacao of instalacoes) matar(instalacao);
  voos = [];
  redeBoa = true;
  for (const instalacao of instalacoes) {
    instalacao.token = servidor.abrirSessao(instalacao.titular, instalacao.aparelho);
    abrir(instalacao);
    let voltas = 0;
    for (;;) {
      const resultado = await doAgora(instalacao).motor.sincronizar();
      conferir();
      if (resultado.situacao !== "em_dia") violar(`no fim: ${JSON.stringify(resultado)}`);
      if ((await ler(instalacao)).fila.length === 0) break;
      await escolher(instalacao, true);
      conferir();
      if (++voltas > 80) violar(`${instalacao.nome} não esvazia a fila`);
    }
  }
  for (const instalacao of instalacoes) {
    await doAgora(instalacao).motor.sincronizar();
    conferir();
    const canonico = (lista: { entity_id: string; version: number; fields: Campos }[]) =>
      lista
        .map(({ entity_id, version, fields }) =>
          JSON.stringify([entity_id, version, Object.entries(fields).sort()]),
        )
        .sort()
        .join("\n");
    const { registros } = await ler(instalacao);
    const lado = canonico(servidor.registros(instalacao.titular));
    if (canonico(registros) !== lado) {
      violar(`${instalacao.nome} não convergiu:\n${canonico(registros)}\nservidor:\n${lado}`);
    }
  }
  for (const chave of confirmadas) {
    const [titular = "", operacao = ""] = chave.split(" ");
    if (servidor.efeitos(titular).filter((efeito) => efeito === operacao).length !== 1) {
      violar(`${operacao} confirmada não tem exatamente um efeito`);
    }
  }
  for (const titular of ["A", "B"]) {
    for (const valor of servidor.registros(titular).flatMap((r) => Object.values(r.fields))) {
      if (eDigitado(valor) && donoDe(valor) !== titular) {
        violar(`o servidor de ${titular} tem valor de outra conta: ${valor}`);
      }
    }
  }
  contar("sequências");
  contar("efeitos no servidor", servidor.efeitos("A").length + servidor.efeitos("B").length);
  return contagem;
}
