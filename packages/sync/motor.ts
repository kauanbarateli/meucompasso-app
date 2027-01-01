/**
 * O motor do cliente: cópia, fila de comandos e cursor. Fala com o mundo por duas portas,
 * o armazém e o transporte; relógio e identificadores entram por parâmetro.
 */

import { exigir } from "@app/base/erros";
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Relogio } from "@app/base/relogio";
import {
  type Acao,
  type Alteracoes,
  bytesDe,
  type Campos,
  type Catalogo,
  CONTRATO,
  type Comando,
  type EntradaDoCatalogo,
  impressaoDoComando,
  LIMITES,
  type PedidoDeEnvio,
  type PedidoDeRecebimento,
  type Recibo,
  type Recusa,
  type RespostaDeEnvio,
  type RespostaDeRecebimento,
  type Valor,
} from "./protocolo.ts";

export type EstadoDaPendencia =
  /** Na fila, para sair ou sair de novo. */
  | "pendente"
  /** Com recibo aplicado, até a cópia mostrar o efeito. */
  | "recebido"
  /** Daqui para baixo, só a escolha da pessoa tira do lugar. */
  | "conflito"
  | "corrigir"
  /** Recusada sem recibo, por um motivo que repetir não resolve: precisa de atenção. */
  | "atencao"
  | "conferir"
  | "rascunho"
  | "defeito";

export interface Pendencia {
  comando: Comando;
  type: string;
  estado: EstadoDaPendencia;
  /** Já foi entregue ao transporte: o servidor pode tê-la aplicado. */
  enviada: boolean;
  criadaEm: string;
  /** A última hora do servidor conhecida quando o comando nasceu. */
  ancora: string | null;
  /** A mesma hora, no nascimento da operação. A escolha da pessoa não a renova. */
  nascidaNoServidor: string | null;
  /**
   * A época em que foi vista a versão de que a cadeia parte. Nulo quando nenhuma versão entra na
   * conta, como na criação.
   */
  epocaDaVersao: string | null;
  /** Valores associados que a tela mostrava, guardados fora do envelope para uma escolha. */
  camposVistos?: Campos;
  recibo?: Recibo;
  /** A época do diário em que o recibo chegou: a versão dele não vale em outra. */
  epocaDoRecibo?: string;
  /** A última recusa sem recibo que a pessoa precisa conhecer. */
  recusa?: Recusa;
}

export interface RegistroLocal {
  type: string;
  entity_id: string;
  version: number;
  fields: Campos;
}

export interface Marcos {
  cursor: string | null;
  epoca: string | null;
  horaDoServidor: string | null;
  ultimaLeitura?: string;
  /** Entre descobrir uma época nova e terminar de recarregar a cópia. */
  restaurando: boolean;
  /**
   * Quantas páginas já entraram. A resposta só vale se nenhuma entrou desde o pedido: o cursor
   * não basta, porque o nulo se repete a cada carga completa.
   */
  paginas: number;
  /** Metadados locais, guardados junto aos marcos no armazém do titular. */
  metadados?: Record<string, Valor>;
}

export interface Transacao {
  registro(entityId: string, type?: string): RegistroLocal | undefined;
  registros(): RegistroLocal[];
  gravar(registro: RegistroLocal): void;
  apagar(entityId: string, type?: string): void;
  /** A carga completa se junta à parte e substitui a cópia de uma vez. */
  descartarCarga(): void;
  gravarNaCarga(registro: RegistroLocal): void;
  apagarDaCarga(entityId: string, type?: string): void;
  trocarCopiaPelaCarga(): void;
  /** Na ordem em que entraram. */
  fila(): Pendencia[];
  enfileirar(pendencia: Pendencia): void;
  atualizar(pendencia: Pendencia): void;
  retirar(operationId: string): void;
  marcos(): Marcos;
  marcar(novos: Partial<Marcos>): void;
}

/** Um armazém é de um titular só. A transação grava tudo ou nada. */
export interface Armazem {
  readonly titular: string;
  transacao<T>(trabalho: (transacao: Transacao) => T): Promise<T>;
}

/** Preso a uma sessão: trocar de sessão é criar outro transporte e outro motor. */
export interface Transporte {
  readonly titular: string;
  enviar(pedido: PedidoDeEnvio): Promise<RespostaDeEnvio>;
  receber(pedido: PedidoDeRecebimento): Promise<RespostaDeRecebimento>;
}

export type Situacao =
  | "em_dia"
  | "salvo_neste_aparelho"
  | "aguardando_envio"
  /** O servidor recusou o envio, sem recibo. O motivo está em `recusa`, na pendência. */
  | "envio_parado"
  | "recebido"
  | "em_conflito"
  | "precisa_correcao"
  | "precisa_de_atencao"
  | "conferir"
  | "defeito";

/** O outro lado de uma pendência, como o cartão dela o mostra. */
export interface OutroLado {
  version: number;
  fields: Campos;
  /**
   * A época do diário desses dados, ou nulo durante a recarga. A versão só quer dizer alguma
   * coisa dentro da própria época.
   */
  epoca: string | null;
}

/** O que a tela mostrava de um registro quando a pessoa agiu. */
export interface Visto extends OutroLado {
  /** A última pendência por baixo do que a tela mostrou. */
  apos: string | null;
}

export interface Visao {
  /** A cópia com as pendências por cima: o que a pessoa vê, e o que a tela devolve ao agir. */
  registros: (RegistroLocal & Visto & { situacao: Situacao })[];
  pendencias: {
    operationId: string;
    entityId: string;
    command: string;
    estado: EstadoDaPendencia;
    criadaEm: string;
    changes: Alteracoes;
    recibo: Recibo | null;
    recusa: Recusa | null;
    /** O que comparar antes de escolher, e o que a escolha devolve ao motor. */
    atual: OutroLado | null;
    /** A versão de onde a operação partiu e a época dela, guardadas junto na fila. */
    partida?: { version: number; epoca: string | null };
    camposVistos?: Campos;
  }[];
}

/**
 * A operação guardada antes de a cópia ser refeita: a versão de partida não diz mais nada, e só a
 * pessoa decide o que fazer com ela.
 */
export const deCopiaRefeita = ({ estado, atual, partida }: Visao["pendencias"][number]) =>
  estado === "conferir" && !!atual && !!partida?.version && partida.epoca !== atual.epoca;

export type Resultado =
  | { situacao: "em_dia" }
  | { situacao: "sem_rede" }
  | { situacao: "pausado" | "adiado"; codigo: string };

export interface Acontecimento {
  command: string;
  /** Vazio na criação: o motor gera o definitivo. */
  entityId?: string;
  /** Os valores novos. A criação leva todos os campos. */
  changes?: Campos;
  /** O que a tela mostrava: obrigatório para editar e excluir. */
  visto?: Visto;
}

export type Escolha =
  /**
   * `visto` é o `atual` que o cartão mostrou, nulo quando não havia outro lado. Em comando
   * `porCampo`, `operacao` diz qual das cadeias paradas do registro a pessoa resolveu.
   */
  | { tipo: "enviar"; visto: OutroLado | null; correcoes?: Campos; operacao?: string }
  /** Só depois de o serviço recusar o identificador. */
  | { tipo: "enviar_como_nova"; visto: OutroLado | null; correcoes?: Campos }
  | { tipo: "descartar"; operacao?: string }
  | { tipo: "descartar_primeira"; operacao: string; visto: OutroLado | null }
  | { tipo: "descartar_exclusao"; operacao: string; exclusao: string; visto: OutroLado | null };

export interface Motor {
  /** Grava a ação da pessoa na fila. Sem nada a mudar, não grava. */
  registrar(
    acontecimento: Acontecimento,
  ): Promise<{ entityId: string; operationId: string | null }>;
  /** Guarda sem alterar o envelope cujo envio ficou sem resposta, para conferência. */
  adotar(titular: string, comando: Comando): Promise<void>;
  /** Busca, envia e busca de novo até não haver o que mandar. Uma rodada por vez. */
  sincronizar(): Promise<Resultado>;
  visao(): Promise<Visao>;
  /** Retira uma mudança ainda não entregue, se nenhuma outra depender dela. */
  desfazer(operationId: string): Promise<void>;
  /** Decide o que espera a pessoa naquele registro, e tudo o que se apoia nisso. */
  resolver(entityId: string, escolha: Escolha, type?: string): Promise<void>;
  /** Ao trocar de sessão ou de conta: daqui em diante, nenhuma resposta grava. */
  encerrar(): void;
}

export interface PortasDoMotor {
  armazem: Armazem;
  transporte: Transporte;
  relogio: Relogio;
  ids: GeradorDeIds;
  catalogo: Catalogo;
  /** Registros virtuais que existem antes da primeira gravação da conta. */
  registrosIniciais?: readonly RegistroLocal[];
}

const SEGURAM: ReadonlySet<EstadoDaPendencia> = new Set([
  "conflito",
  "corrigir",
  "atencao",
  "conferir",
  "defeito",
]);
const PAUSAM = new Set([
  "aceite_pendente",
  "app_desatualizado",
  "conta_excluida",
  "conta_suspensa",
  // O Mac há 30 dias sem o serviço responder: a fila espera a internet.
  "sem_contato",
  "sem_sessao",
]);
const PRAZO = LIMITES.diasAteConferir * 24 * 60 * 60 * 1000;
const RETENCAO = LIMITES.diasDeRetencao * 24 * 60 * 60 * 1000;

/**
 * Já foi ao servidor há mais tempo que ele guarda o recibo: o identificador não protege mais, e
 * sair de novo poderia aplicar duas vezes. Quem conta é o relógio do servidor, o mesmo que apaga.
 */
function semRecibo({ enviada, nascidaNoServidor }: Pendencia, horaDoServidor: string | null) {
  if (!enviada || !nascidaNoServidor || !horaDoServidor) return false;
  return Date.parse(horaDoServidor) - Date.parse(nascidaNoServidor) >= RETENCAO;
}

const ENCERRADO = { situacao: "pausado", codigo: "encerrado" } as const;
const JA_ENCERRADO = "Este motor foi encerrado.";
const MUDOU = "O registro mudou. Confira de novo.";
const SEM_TELA = "Diga o que a tela mostrava.";

type Visivel = Omit<RegistroLocal, "entity_id" | "version">;
/** O que havia quando uma página foi pedida. */
type AntesDaBusca = Pick<Marcos, "paginas"> & { confirmadas: ReadonlySet<string> };
type Novo = Omit<Comando, "contract" | "operation_id" | "created_at">;

/** Aceita somente valores que o JSON mantém, inclusive objetos do contrato de cada módulo. */
function valorRepresentavel(valor: unknown, niveis = 20): boolean {
  if (valor === null || typeof valor === "string" || typeof valor === "boolean") return true;
  if (typeof valor === "number") return Number.isFinite(valor);
  if (niveis === 0 || typeof valor !== "object") return false;
  if (Array.isArray(valor)) {
    if (Object.getOwnPropertySymbols(valor).length) return false;
    if (
      Object.keys(valor).some(
        (chave) => !/^(0|[1-9]\d*)$/.test(chave) || Number(chave) >= valor.length,
      )
    )
      return false;
    return Array.from(valor).every((item) => valorRepresentavel(item, niveis - 1));
  }
  if (![Object.prototype, null].includes(Object.getPrototypeOf(valor))) return false;
  if (Object.getOwnPropertySymbols(valor).length) return false;
  return Object.values(valor).every((item) => valorRepresentavel(item, niveis - 1));
}

const temTexto = (pendencia: Pendencia) => Object.keys(pendencia.comando.changes).length > 0;

function novosDe(changes: Alteracoes): Campos {
  return Object.fromEntries(Object.entries(changes).map(([campo, { next }]) => [campo, next]));
}

export function criarMotor({
  armazem,
  transporte,
  relogio,
  ids,
  catalogo,
  registrosIniciais = [],
}: PortasDoMotor): Motor {
  exigir(armazem.titular === transporte.titular, "A sessão é de outra conta.");
  let emCurso: Promise<Resultado> | null = null;
  let pedidaDeNovo = false;
  let encerrado = false;

  const copiaDe = (tx: Transacao, entityId: string, type?: string) => {
    const existente = tx.registro(entityId, type);
    if (existente) return existente;
    const padrao = Object.values(catalogo).find(
      (entrada) => entrada.type === type && entrada.acao === "editar" && entrada.semRegistro,
    );
    if (type !== undefined && padrao?.acao === "editar" && padrao.semRegistro) {
      return { type, entity_id: entityId, version: 1, fields: { ...padrao.semRegistro } };
    }
    const iniciais = registrosIniciais.filter(
      (registro) =>
        registro.entity_id === entityId && (type === undefined || registro.type === type),
    );
    exigir(iniciais.length <= 1, "Informe o tipo do registro.");
    return iniciais[0];
  };

  function acaoDe(command: string): EntradaDoCatalogo {
    const entrada = catalogo[command];
    exigir(entrada, "Comando desconhecido.");
    return entrada;
  }

  /**
   * O que um comando `porCampo` disputa: os campos dele. Nulo quando disputa o registro inteiro.
   */
  function parteDe(comando: Comando): string | null {
    const entrada = acaoDe(comando.command);
    return entrada.acao !== "criar" && entrada.porCampo
      ? Object.keys(comando.changes).sort().join()
      : null;
  }

  /** As que se esperam: a criação do registro e, de um comando `porCampo`, só a mesma parte. */
  const mesmaCadeia = (pendencias: Pendencia[], parte: string | null) =>
    parte === null
      ? pendencias
      : pendencias.filter(
          ({ comando }) => acaoDe(comando.command).acao === "criar" || parteDe(comando) === parte,
        );

  function comandoPara(type: string, acao: Acao): string {
    const nome = Object.keys(catalogo).find(
      (chave) => catalogo[chave]?.type === type && catalogo[chave].acao === acao,
    );
    exigir(nome, "Comando desconhecido.");
    return nome;
  }

  /**
   * O registro como fica com as pendências por cima, na ordem. Com o registro já na cópia, a
   * criação aconteceu e não volta por cima dele, a não ser que a pessoa a esteja reenviando.
   */
  function sobrepor(
    base: Visivel | null,
    pendencias: Pendencia[],
    criacaoEdita = false,
  ): Visivel | null {
    return pendencias.reduce<Visivel | null>((atual, pendencia) => {
      const { type, acao } = acaoDe(pendencia.comando.command);
      const novos = novosDe(pendencia.comando.changes);
      if (acao === "criar" && !atual) return { type, fields: novos };
      if (acao === "criar" && !criacaoEdita) return atual;
      if (acao === "excluir" || !atual) return null;
      return { type: atual.type, fields: { ...atual.fields, ...novos } };
    }, base);
  }

  /** O que a cópia ainda não tem. Confirmado que ela já traz não conta mais. */
  const foraDaCopia = (copia: RegistroLocal | undefined, pendencias: Pendencia[]) =>
    pendencias.filter(
      ({ estado, recibo }) =>
        estado !== "recebido" || !copia || (recibo?.version ?? Infinity) > copia.version,
    );

  /** O que a pessoa vê de um registro. */
  const visivelDe = (copia: RegistroLocal | undefined, pendencias: Pendencia[]) =>
    sobrepor(copia ?? null, foraDaCopia(copia, pendencias));

  const doRegistro = (tx: Transacao, entityId: string, type?: string) =>
    tx
      .fila()
      .filter(
        (pendencia) =>
          pendencia.comando.entity_id === entityId &&
          (type === undefined || pendencia.type === type),
      );

  const semRascunho = (pendencias: Pendencia[]) =>
    pendencias.filter((pendencia) => pendencia.estado !== "rascunho");

  /** Durante a recarga a cópia ainda é a antiga, e a versão dela não vale na época nova. */
  const epocaDosDados = ({ epoca, restaurando }: Marcos) => (restaurando ? null : epoca);

  /** A versão que a tela mostrou é de outro diário, e o mesmo número pode ser outro conteúdo. */
  const deOutraEpoca = (tx: Transacao, visto: OutroLado) =>
    visto.version > 0 && visto.epoca !== epocaDosDados(tx.marcos());

  /**
   * A exclusão só tem a versão para se defender. Partindo de outra época, o número pode ter
   * repetido com outro conteúdo, na própria operação ou na que ela cita.
   */
  const versaoRepetida = ({ comando, epocaDaVersao }: Pendencia, epoca: string | null) =>
    acaoDe(comando.command).acao === "excluir" && epocaDaVersao !== null && epocaDaVersao !== epoca;

  function enfileirar(
    tx: Transacao,
    novo: Novo,
    estado: EstadoDaPendencia = "pendente",
    visto?: OutroLado | null,
  ): string {
    const agora = relogio.agora();
    const comando: Comando = {
      contract: CONTRATO,
      operation_id: ids.novo(),
      created_at: agora,
      ...novo,
    };
    exigir(
      bytesDe(comando) <= LIMITES.bytesPorComando,
      "Este texto é grande demais para enviar. Encurte antes de salvar.",
    );
    const citada = tx.fila().find((p) => p.comando.operation_id === comando.after);
    const epocaVista = visto && comando.observed_version ? (visto.epoca ?? "") : null;
    const entrada = acaoDe(comando.command);
    const associados =
      entrada.acao === "editar"
        ? [
            ...Object.keys(comando.changes).flatMap((campo) => [
              ...(entrada.acompanha?.[campo] ?? []),
              ...(entrada.limpaAoNulo?.[campo] ?? []),
            ]),
            ...(entrada.camposAfetados ?? []),
          ]
        : [];
    const camposVistos =
      visto &&
      Object.fromEntries(
        associados.flatMap((campo) => {
          const valor = visto.fields[campo];
          return valor === undefined ? [] : [[campo, valor]];
        }),
      );
    tx.enfileirar({
      ...(camposVistos && Object.keys(camposVistos).length ? { camposVistos } : {}),
      epocaDaVersao: citada?.epocaDaVersao ?? epocaVista,
      comando,
      type: acaoDe(comando.command).type,
      estado,
      enviada: false,
      criadaEm: agora,
      ancora: tx.marcos().horaDoServidor,
      nascidaNoServidor: tx.marcos().horaDoServidor,
    });
    return comando.operation_id;
  }

  async function registrar({ command, entityId, changes = {}, visto }: Acontecimento) {
    const entrada = acaoDe(command);
    exigir(
      Object.values(changes).every((valor) => valorRepresentavel(valor)),
      "Valor inválido.",
    );
    exigir(entrada.acao === "criar" || entityId, "Diga qual registro.");
    if (entrada.acao === "criar") {
      exigir(
        entrada.campos.every((campo) => changes[campo] !== undefined),
        "A criação leva todos os campos, com os padrões preenchidos.",
      );
    } else {
      exigir(visto, SEM_TELA);
    }
    // O contrato só aceita identificador em minúsculas, e o UUID do Swift sai em maiúsculas.
    const alvo = entityId?.toLowerCase() ?? ids.novo();

    return armazem.transacao((tx) => {
      exigir(!encerrado, JA_ENCERRADO);
      const copia = copiaDe(tx, alvo, entrada.type);
      const naFila = semRascunho(doRegistro(tx, alvo, entrada.type));
      const visivel = visivelDe(copia, naFila);
      const nada = { entityId: alvo, operationId: null };

      if (entrada.acao === "criar") {
        exigir(!copia && !visivel, "O registro já existe.");
        const alteracoes = Object.fromEntries(
          Object.entries(changes).map(([campo, next]) => [campo, { next }]),
        );
        const operationId = enfileirar(tx, {
          command,
          entity_id: alvo,
          observed_version: null,
          after: null,
          changes: alteracoes,
        });
        return { entityId: alvo, operationId };
      }

      const tela = visto as Visto;
      const alteracoes: Alteracoes = {};
      for (const [campo, next] of Object.entries(changes)) {
        const seen = tela.fields[campo] ?? null;
        // O que a pessoa não mexeu não sai, mesmo que a cópia já traga outro valor.
        if (seen !== next) alteracoes[campo] = { seen, next };
      }
      const exclui = entrada.acao === "excluir";
      if (!exclui && Object.keys(alteracoes).length === 0) return nada;
      if (entrada.acao === "editar") {
        // Os acompanhantes preservam o que a tela via, mesmo sem mudança de valor.
        for (const campo of Object.keys(alteracoes)) {
          for (const acompanhante of entrada.acompanha?.[campo] ?? []) {
            if (acompanhante in alteracoes) continue;
            const seen = tela.fields[acompanhante] ?? null;
            alteracoes[acompanhante] = { seen, next: seen };
          }
          if (changes[campo] === null) {
            for (const acompanhante of entrada.limpaAoNulo?.[campo] ?? []) {
              if (acompanhante in alteracoes) continue;
              const seen = tela.fields[acompanhante] ?? null;
              alteracoes[acompanhante] = { seen, next: null };
            }
          }
        }
      }
      const parte = entrada.porCampo ? Object.keys(alteracoes).sort().join() : null;
      // Excluído em outro lugar com a tela aberta: excluir já está feito, e o texto fica guardado.
      if (!visivel && exclui) return nada;
      const estado = !visivel
        ? "rascunho"
        : exclui && deOutraEpoca(tx, tela)
          ? "conferir"
          : "pendente";
      const operationId = enfileirar(
        tx,
        {
          command,
          entity_id: alvo,
          observed_version: tela.version || null,
          // A edição entra no fim da fila do registro, mesmo vinda de uma tela antiga: a cadeia é
          // uma só, e nada depois pula o que ficou no meio. A exclusão cita o que a tela mostrava.
          // O de campo independente só cita o que mexe no mesmo campo, ou a criação por sair.
          after: exclui
            ? tela.apos
            : (foraDaCopia(copia, mesmaCadeia(naFila, parte)).at(-1)?.comando.operation_id ??
              (parte === null ? tela.apos : null)),
          changes: exclui ? {} : alteracoes,
        },
        estado,
        tela,
      );
      return { entityId: alvo, operationId };
    });
  }

  // A entrada automática guarda o envelope recebido: não fabrica identificador nem conteúdo.
  async function adotar(titular: string, comando: Comando): Promise<void> {
    exigir(titular === armazem.titular, "A operação pertence a outra conta.");
    const entrada = acaoDe(comando.command);
    exigir(comando.contract === CONTRATO, "Contrato desconhecido.");
    exigir(
      comando.entity_id === comando.entity_id.toLowerCase() &&
        comando.operation_id === comando.operation_id.toLowerCase(),
      "Identificador inválido.",
    );
    exigir(bytesDe(comando) <= LIMITES.bytesPorComando, "Este texto é grande demais para enviar.");
    exigir(
      Object.values(comando.changes).every(({ next, seen }) =>
        [next, ...(seen === undefined ? [] : [seen])].every((valor) => valorRepresentavel(valor)),
      ),
      "Valor inválido.",
    );
    await armazem.transacao((tx) => {
      exigir(!encerrado, JA_ENCERRADO);
      const existente = tx.fila().find((p) => p.comando.operation_id === comando.operation_id);
      if (existente) {
        exigir(
          impressaoDoComando(existente.comando) === impressaoDoComando(comando),
          "Operação já existe com outro conteúdo.",
        );
        return;
      }
      const marcos = tx.marcos();
      tx.enfileirar({
        comando: structuredClone(comando),
        type: entrada.type,
        estado: "conferir",
        enviada: true,
        criadaEm: comando.created_at,
        ancora: marcos.horaDoServidor,
        nascidaNoServidor: marcos.horaDoServidor,
        epocaDaVersao: comando.observed_version ? marcos.epoca : null,
      });
    });
  }

  function parada(codigo: string): Resultado {
    return { situacao: PAUSAM.has(codigo) ? "pausado" : "adiado", codigo };
  }

  /** Uma página. Verdadeiro quando a cópia alcançou o diário. */
  function aplicarPagina(
    tx: Transacao,
    pedido: PedidoDeRecebimento,
    { paginas, confirmadas }: AntesDaBusca,
    resposta: Exclude<RespostaDeRecebimento, { error: unknown }>,
  ): boolean {
    const marcos = tx.marcos();
    // Outro motor já andou depois deste pedido: a página é velha e a cópia não volta atrás.
    if (marcos.paginas !== paginas) return false;
    const mudouDeEpoca = marcos.epoca !== null && resposta.epoch !== marcos.epoca;
    const restaurando = marcos.restaurando || mudouDeEpoca;
    tx.marcar({
      epoca: resposta.epoch,
      horaDoServidor: resposta.server_time,
      restaurando,
      paginas: paginas + 1,
    });
    for (const pendencia of tx.fila()) {
      pendencia.ancora ??= resposta.server_time;
      pendencia.nascidaNoServidor ??= resposta.server_time;
      // O servidor restaurado pode não ter o que confirmou: a mesma operação sai de novo.
      if (mudouDeEpoca && pendencia.estado === "recebido") {
        pendencia.estado = "pendente";
        delete pendencia.recibo;
        delete pendencia.epocaDoRecibo;
      }
      // Depois de restaurar, o número de versão pode repetir com outro conteúdo.
      const porVersao = acaoDe(pendencia.comando.command).acao === "excluir";
      if (restaurando && porVersao && pendencia.estado === "pendente") {
        pendencia.estado = "conferir";
      }
      tx.atualizar(pendencia);
    }
    if (resposta.status === "cursor_expired") {
      tx.marcar({ cursor: null });
      return false;
    }
    if (resposta.snapshot && pedido.cursor === null) tx.descartarCarga();
    for (const mudanca of resposta.changes) {
      const { type, entity_id, version } = mudanca;
      if (mudanca.operation === "delete") {
        if (resposta.snapshot) tx.apagarDaCarga(entity_id, type);
        else tx.apagar(entity_id, type);
      } else if (mudanca.operation === "upsert") {
        const registro = { type, entity_id, version, fields: mudanca.fields };
        if (resposta.snapshot) tx.gravarNaCarga(registro);
        else tx.gravar(registro);
      }
    }
    tx.marcar({ cursor: resposta.cursor });
    if (resposta.snapshot) {
      if (!resposta.has_more) {
        tx.trocarCopiaPelaCarga();
        tx.marcar({ restaurando: false });
      }
      // O que mudou durante a carga ainda está no diário.
      return false;
    }
    if (resposta.has_more) return false;
    tx.marcar({ ultimaLeitura: resposta.server_time });
    // O que foi confirmado depois do pedido pode não estar nesta página: fica para a próxima.
    for (const { comando, estado } of tx.fila()) {
      const { operation_id } = comando;
      if (estado === "recebido" && confirmadas.has(operation_id)) tx.retirar(operation_id);
    }
    return true;
  }

  async function receberTudo(): Promise<Resultado | null> {
    for (;;) {
      const antes = await armazem.transacao((tx) => ({
        ...tx.marcos(),
        confirmadas: new Set(
          tx.fila().flatMap((p) => (p.estado === "recebido" ? [p.comando.operation_id] : [])),
        ),
      }));
      const { cursor } = antes;
      if (encerrado) return ENCERRADO;
      const pedido = { contract: CONTRATO, request_id: ids.novo(), cursor } as const;
      let resposta: RespostaDeRecebimento;
      try {
        resposta = await transporte.receber(pedido);
      } catch {
        return { situacao: "sem_rede" };
      }
      // Resposta de outro pedido é como resposta nenhuma.
      if (resposta.request_id !== pedido.request_id) return { situacao: "sem_rede" };
      if ("error" in resposta) {
        const { code } = resposta.error;
        return parada(code);
      }
      if (resposta.status !== "ok" && resposta.status !== "cursor_expired") {
        return parada("indisponivel");
      }
      const pagina = resposta;
      const alcancou = await armazem.transacao((tx) =>
        encerrado ? null : aplicarPagina(tx, pedido, antes, pagina),
      );
      if (alcancou === null) return ENCERRADO;
      if (alcancou) return null;
    }
  }

  /** Marca o que passou do prazo e devolve o que cabe no próximo lote, na ordem da fila. */
  function separarLote(
    tx: Transacao,
    maximo: number,
    adiados: ReadonlyMap<string, string>,
  ): { commands: Comando[]; epoch: string } {
    const agora = Date.parse(relogio.agora());
    const { horaDoServidor, epoca } = tx.marcos();
    const epoch = epoca ?? "";
    const seguros = new Set<string>();
    const parciaisParados = new Set<string>();
    const lote: Comando[] = [];
    let bytes = bytesDe({ contract: CONTRATO, request_id: ids.novo(), epoch, commands: [] });
    let cheio = false;
    for (const pendencia of tx.fila()) {
      const { entity_id, operation_id } = pendencia.comando;
      if (pendencia.estado === "pendente") {
        // Vale a maior das duas idades: o relógio do aparelho sozinho pode ter sido atrasado.
        const peloServidor =
          pendencia.ancora && horaDoServidor
            ? Date.parse(horaDoServidor) - Date.parse(pendencia.ancora)
            : 0;
        const parada = Math.max(agora - Date.parse(pendencia.criadaEm), peloServidor) > PRAZO;
        const semGarantia =
          semRecibo(pendencia, horaDoServidor) || versaoRepetida(pendencia, epoca);
        if (parada || semGarantia) {
          pendencia.estado = "conferir";
          tx.atualizar(pendencia);
        }
      }
      const parte = parteDe(pendencia.comando);
      // Tipos diferentes podem repetir o identificador: quem segura é o par.
      const chave = JSON.stringify([pendencia.type, entity_id]);
      // O que segura o registro segura tudo dele; o de um campo, só quem mexe no mesmo.
      const presa = parte === null ? chave : `${chave} ${parte}`;
      if (SEGURAM.has(pendencia.estado) || adiados.has(operation_id)) {
        seguros.add(presa);
        if (parte !== null) parciaisParados.add(chave);
      } else if (
        pendencia.estado === "pendente" &&
        !seguros.has(chave) &&
        !seguros.has(presa) &&
        !(acaoDe(pendencia.comando.command).acao === "excluir" && parciaisParados.has(chave)) &&
        !cheio
      ) {
        const comEste = bytes + bytesDe(pendencia.comando) + 1;
        // Depois do primeiro que não couber, ninguém passa na frente dele.
        cheio = lote.length >= maximo || (lote.length > 0 && comEste > LIMITES.bytesPorLote);
        if (!cheio) {
          bytes = comEste;
          pendencia.enviada = true;
          tx.atualizar(pendencia);
          lote.push(pendencia.comando);
        }
      }
    }
    return { commands: lote, epoch };
  }

  function aplicarRecibo(tx: Transacao, pendencia: Pendencia, recibo: Recibo) {
    pendencia.recibo = recibo;
    pendencia.epocaDoRecibo = tx.marcos().epoca ?? "";
    delete pendencia.recusa;
    if (recibo.result === "rejected" && recibo.code === "nao_encontrado") {
      // O registro não existe mais: o que tem texto vira rascunho, o resto já está feito.
      tx.atualizar(pendencia);
      for (const outra of doRegistro(tx, pendencia.comando.entity_id, pendencia.type)) {
        if (outra.estado === "recebido" || outra.estado === "rascunho") continue;
        if (temTexto(outra)) tx.atualizar({ ...outra, estado: "rascunho" });
        else tx.retirar(outra.comando.operation_id);
      }
      return;
    }
    const entrada = acaoDe(pendencia.comando.command);
    // A criação que já tinha chegado, reenviada depois de o recibo ser apagado, volta recusada
    // porque o identificador existe. Com a cópia trazendo o mesmo conteúdo, está salva. Com algo do
    // registro atrás dela na fila, fica: o que a cita só tem saída pelo cartão dela.
    if (entrada.acao === "criar" && recibo.result === "rejected" && recibo.code === "invalido") {
      const { entity_id, operation_id, changes } = pendencia.comando;
      const salvo = tx.registro(entity_id, pendencia.type)?.fields;
      if (
        doRegistro(tx, entity_id, pendencia.type).length === 1 &&
        salvo &&
        Object.entries(changes).every(
          ([campo, { next }]) => JSON.stringify(salvo[campo] ?? null) === JSON.stringify(next),
        )
      ) {
        tx.retirar(operation_id);
        return;
      }
    }
    const semGravar = entrada.acao === "criar" ? undefined : entrada.semGravar;
    if (semGravar && recibo.result === "applied" && recibo.change_number === null) {
      pendencia.estado = "corrigir";
      pendencia.recusa = { code: "sem_gravar", message: semGravar };
      tx.atualizar(pendencia);
      return;
    }
    const estados = { applied: "recebido", conflict: "conflito", rejected: "corrigir" } as const;
    pendencia.estado = estados[recibo.result] ?? "defeito";
    tx.atualizar(pendencia);
  }

  /** Aplica as respostas do lote. Devolve o motivo quando nada andou. */
  function aplicarLote(
    tx: Transacao,
    resposta: Exclude<RespostaDeEnvio, { error: unknown }>,
    adiados: Map<string, string>,
  ): Resultado | null {
    // Recibo de antes de uma restauração já descoberta não diz nada sobre o servidor de agora.
    if (resposta.epoch !== tx.marcos().epoca) return parada("indisponivel");
    let andou = false;
    let codigo = "indisponivel";
    let noLimite = false;
    let pausa: string | undefined;
    const comRecibo = new Set<string>();
    for (const item of resposta.results) {
      const fila = tx.fila();
      const pendencia = fila.find((p) => p.comando.operation_id === item.operation_id);
      if (pendencia?.estado !== "pendente") continue;
      if ("receipt" in item) {
        andou = true;
        comRecibo.add(item.operation_id);
        aplicarRecibo(tx, pendencia, item.receipt);
        continue;
      }
      const { after } = pendencia.comando;
      const { error } = item;
      // A citada que ainda está na fila sai antes. A que não está não tem como ser reenviada.
      const citadaSumiu =
        error.code === "operacao_anterior_desconhecida" &&
        !comRecibo.has(after ?? "") &&
        !fila.some((p) => p.comando.operation_id === after && p.estado !== "rascunho");
      if (error.code === "conflito_de_recibo") {
        tx.atualizar({ ...pendencia, estado: "defeito", recusa: error });
      } else if (error.code === "invalido") {
        tx.atualizar({ ...pendencia, estado: "atencao", recusa: error });
      } else if (citadaSumiu) {
        tx.atualizar({ ...pendencia, estado: "conferir", recusa: error });
      } else if (error.code === "operacao_anterior_desconhecida") {
        // O serviço afirmou que este comando não foi aplicado; a cadeia continua na ordem.
        tx.atualizar({ ...pendencia, recusa: error });
        codigo = error.code;
        continue;
      } else {
        // Fica pendente, com o motivo à vista.
        tx.atualizar({ ...pendencia, recusa: error });
        if (PAUSAM.has(error.code)) {
          pausa = error.code;
          continue;
        }
        // O limite é da conta: insistir com os outros só o gasta.
        if (error.code === "limite") {
          noLimite = true;
          continue;
        }
        // Só este comando espera, e o que se apoia nele. Os outros seguem nesta rodada.
        adiados.set(item.operation_id, error.code);
      }
      andou = true;
    }
    if (pausa) return parada(pausa);
    if (noLimite) return parada("limite");
    return andou ? null : parada(codigo);
  }

  /** O pedido inteiro foi recusado: cada comando dele guarda o motivo, para a tela dizer. */
  function anotar(tx: Transacao, comandos: Comando[], recusa: Recusa) {
    const ids = new Set(comandos.map((comando) => comando.operation_id));
    for (const pendencia of tx.fila()) {
      if (pendencia.estado !== "pendente" || !ids.has(pendencia.comando.operation_id)) continue;
      tx.atualizar({ ...pendencia, recusa });
    }
  }

  /** O pedido com este comando sozinho foi recusado: é ele que precisa de atenção. */
  function isolar(tx: Transacao, operationId: string, recusa: Recusa) {
    const pendencia = tx.fila().find((p) => p.comando.operation_id === operationId);
    if (pendencia?.estado === "pendente") {
      tx.atualizar({ ...pendencia, estado: "atencao", recusa });
    }
  }

  async function ciclo(): Promise<Resultado> {
    let maximo: number = LIMITES.comandosPorLote;
    /** O que o servidor recusou nesta rodada, e por quê. */
    const adiados = new Map<string, string>();
    for (;;) {
      const interrompido = await receberTudo();
      if (interrompido) return interrompido;
      const lote = await armazem.transacao((tx) =>
        encerrado ? null : separarLote(tx, maximo, adiados),
      );
      if (!lote) return ENCERRADO;
      const [primeiro] = lote.commands;
      const recusado = [...adiados.values()].at(-1);
      if (!primeiro) return recusado ? parada(recusado) : { situacao: "em_dia" };

      const pedido: PedidoDeEnvio = { contract: CONTRATO, request_id: ids.novo(), ...lote };
      let resposta: RespostaDeEnvio;
      try {
        resposta = await transporte.enviar(pedido);
      } catch {
        return { situacao: "sem_rede" };
      }
      if (resposta.request_id !== pedido.request_id) return { situacao: "sem_rede" };
      if ("error" in resposta) {
        const { error } = resposta;
        const corta = error.code === "limite" || error.code === "invalido";
        // Cortar ao meio acha o tamanho que passa, ou o comando que derruba o pedido.
        if (corta && lote.commands.length > 1) {
          maximo = Math.floor(lote.commands.length / 2);
          continue;
        }
        if (error.code !== "invalido") {
          await armazem.transacao((tx) => {
            if (!encerrado) anotar(tx, lote.commands, error);
          });
          return parada(error.code);
        }
        await armazem.transacao((tx) => {
          if (!encerrado) isolar(tx, primeiro.operation_id, error);
        });
        maximo = LIMITES.comandosPorLote;
        continue;
      }
      const respondido = resposta;
      const semAndar = await armazem.transacao((tx) =>
        encerrado ? ENCERRADO : aplicarLote(tx, respondido, adiados),
      );
      if (semAndar) return semAndar;
    }
  }

  function situacaoDe(pendencias: Pendencia[]): Situacao {
    const tem = (estado: EstadoDaPendencia) => pendencias.some((p) => p.estado === estado);
    if (tem("conflito")) return "em_conflito";
    if (tem("defeito")) return "defeito";
    if (tem("atencao")) return "precisa_de_atencao";
    if (tem("corrigir")) return "precisa_correcao";
    if (tem("conferir")) return "conferir";
    if (pendencias.some((p) => p.estado === "pendente" && p.recusa)) return "envio_parado";
    if (pendencias.some((p) => p.estado === "pendente" && !p.enviada)) {
      return "salvo_neste_aparelho";
    }
    if (tem("pendente")) return "aguardando_envio";
    return tem("recebido") ? "recebido" : "em_dia";
  }

  /**
   * O que o servidor tem, até onde o cliente sabe: a cópia e o que já foi confirmado. O que
   * ainda não saiu do aparelho não entra, porque pode nem chegar.
   */
  function outroLado(tx: Transacao, entityId: string, type: string): OutroLado | null {
    const marcos = tx.marcos();
    const copia = copiaDe(tx, entityId, type);
    const pendencias = semRascunho(doRegistro(tx, entityId, type));
    const base = visivelDe(
      copia,
      pendencias.filter((p) => p.estado === "recebido"),
    );
    if (!base) return null;
    const version = copia?.version ?? 0;
    const fields = { ...base.fields };
    // O recibo de conflito pode ter mostrado um valor que a cópia ainda não tem.
    for (const { recibo, epocaDoRecibo } of pendencias) {
      if (!recibo?.version || recibo.version <= version || epocaDoRecibo !== marcos.epoca) continue;
      for (const { field, current } of recibo.conflicts) {
        if (current !== undefined) fields[field] = current;
      }
    }
    return { version, fields, epoca: epocaDosDados(marcos) };
  }

  function visao(): Promise<Visao> {
    return armazem.transacao((tx) => {
      const fila = tx.fila();
      const epoca = epocaDosDados(tx.marcos());
      const alvos = new Set([
        ...registrosIniciais.map((registro) => JSON.stringify([registro.type, registro.entity_id])),
        ...tx.registros().map((registro) => JSON.stringify([registro.type, registro.entity_id])),
        ...semRascunho(fila).map((pendencia) =>
          JSON.stringify([pendencia.type, pendencia.comando.entity_id]),
        ),
      ]);
      const registros = [...alvos].flatMap((alvo) => {
        const [type, entityId] = JSON.parse(alvo) as [string, string];
        const copia = copiaDe(tx, entityId, type);
        const pendencias = semRascunho(doRegistro(tx, entityId, type));
        const visivel = visivelDe(copia, pendencias);
        if (!visivel) return [];
        const ultima = foraDaCopia(copia, pendencias).at(-1);
        return [
          {
            ...visivel,
            entity_id: entityId,
            version: copia?.version ?? 0,
            // A tela que mostra uma mudança de antes da restauração leva a época dela, mesmo que a
            // mudança já tenha saído da fila quando a pessoa agir.
            epoca: ultima?.epocaDaVersao ?? epoca,
            apos: ultima?.comando.operation_id ?? null,
            situacao: situacaoDe(pendencias),
          },
        ];
      });
      const pendencias = fila.map((pendencia) => {
        const { comando, type, estado, criadaEm, recibo, recusa, epocaDaVersao, camposVistos } =
          pendencia;
        return {
          operationId: comando.operation_id,
          entityId: comando.entity_id,
          command: comando.command,
          estado,
          criadaEm,
          changes: comando.changes,
          ...(camposVistos && { camposVistos }),
          recibo: recibo ?? null,
          recusa: recusa ?? null,
          atual: outroLado(tx, comando.entity_id, type),
          partida: { version: comando.observed_version ?? 0, epoca: epocaDaVersao ?? null },
        };
      });
      return { registros, pendencias };
    });
  }

  /**
   * Os campos que a pessoa escreveu no que está preso ou corrigiu agora. Os outros ela não
   * tocou: ficam como o servidor os tiver.
   */
  function escritos(soltas: Pendencia[], correcoes: Campos = {}): Set<string> {
    const campos = new Set(Object.keys(correcoes));
    for (const { comando } of soltas) {
      const criada = acaoDe(comando.command).acao === "criar";
      for (const [campo, { next }] of Object.entries(comando.changes)) {
        // Em branco no formulário de criação não é pedido de apagar o que veio depois.
        if (!criada || (next !== "" && next !== null)) campos.add(campo);
      }
    }
    return campos;
  }

  /** Refaz o que a pessoa quer como um comando novo sobre o que o cartão mostrou. */
  function refazer(
    tx: Transacao,
    entityId: string,
    anteriores: Pendencia[],
    presas: Pendencia[],
    {
      visto,
      correcoes,
      comoNova,
      camposExibidos = [],
    }: {
      visto: OutroLado | null;
      correcoes?: Campos | undefined;
      comoNova: boolean;
      camposExibidos?: readonly string[];
    },
  ) {
    const type = presas[0]?.type ?? anteriores[0]?.type;
    const copia = copiaDe(tx, entityId, type);
    const base = visivelDe(copia, anteriores);
    // A criação que já chegou: o que a pessoa escreveu nela vale como edição do que ela viu.
    const querido = sobrepor(base, presas, base !== null);
    // O que já foi confirmado não se refaz e não sai da fila: a próxima busca o traz.
    const soltas = presas.filter((p) => p.estado !== "recebido");
    const confirmadas = presas.filter((p) => p.estado === "recebido");
    const quis = (acao: Acao) =>
      soltas.find((p) => acaoDe(p.comando.command).acao === acao)?.comando.command;
    const criacao = soltas.find((p) => acaoDe(p.comando.command).acao === "criar")?.comando;

    // Sem onde gravar, a correção não se perde: fica guardada como o resto do texto.
    if (correcoes && !querido) {
      const [{ type }] = soltas as [Pendencia];
      const changes = Object.fromEntries(
        Object.entries(correcoes).map(([campo, next]) => [campo, { next }]),
      );
      const command = quis("editar") ?? comandoPara(type, "editar");
      enfileirar(
        tx,
        { command, entity_id: entityId, observed_version: null, after: null, changes },
        "rascunho",
      );
    }

    // Sem registro e sem criação na cadeia, não há para onde mandar: o texto fica guardado.
    if (!base && !criacao) {
      for (const presa of soltas) {
        if (temTexto(presa)) tx.atualizar({ ...presa, estado: "rascunho" });
        else tx.retirar(presa.comando.operation_id);
      }
      return;
    }
    for (const presa of soltas) tx.retirar(presa.comando.operation_id);
    const fields = querido && { ...querido.fields, ...correcoes };
    const naFrente = foraDaCopia(copia, [...anteriores, ...confirmadas]);
    const comum = {
      entity_id: entityId,
      observed_version: visto?.version || null,
      after: naFrente.at(-1)?.comando.operation_id ?? null,
    };

    if (!base) {
      if (!criacao || !fields) return;
      const entrada = acaoDe(criacao.command);
      exigir(entrada.acao === "criar", "Comando desconhecido.");
      const alvo = comoNova ? ids.novo() : entityId;
      const camposDaCriacao = new Set([
        ...entrada.campos,
        ...(entrada.camposOpcionais ?? []).filter((campo) => fields[campo] !== undefined),
      ]);
      const changes = Object.fromEntries(
        [...camposDaCriacao].map((campo) => [campo, { next: fields[campo] ?? null }]),
      );
      // Cada ação mantém seu comando. O recibo anterior fornece a versão nova à próxima.
      let after = enfileirar(tx, {
        command: criacao.command,
        entity_id: alvo,
        observed_version: null,
        after: null,
        changes,
      });
      for (const { comando } of soltas) {
        const { acao } = acaoDe(comando.command);
        if (acao === "criar") continue;
        const alteracoes = Object.fromEntries(
          Object.entries(comando.changes).filter(([campo]) => !camposDaCriacao.has(campo)),
        );
        if (acao === "editar" && Object.keys(alteracoes).length === 0) continue;
        after = enfileirar(tx, {
          command: comando.command,
          entity_id: alvo,
          observed_version: null,
          after,
          changes: alteracoes,
        });
      }
    } else if (!fields) {
      const command = quis("excluir") ?? comandoPara(base.type, "excluir");
      enfileirar(tx, { ...comum, command, changes: {} }, "pendente", visto);
    } else {
      // O cartão mostrou o que o servidor tem. O que ainda sai antes deste entra por cima.
      const antes = naFrente.filter((p) => p.estado !== "recebido");
      const partida = visto ? sobrepor({ type: base.type, fields: visto.fields }, antes) : base;
      const permitidos = escritos(soltas, correcoes);
      const iniciais = { ...(partida ?? base).fields };
      // Só refaz um campo cujo resultado ainda difere do que o serviço já tem.
      const necessarios = new Set(
        [...permitidos].filter((campo) => (fields[campo] ?? null) !== (iniciais[campo] ?? null)),
      );
      const efeitos = new Set(
        soltas.flatMap(({ comando }) => {
          const entrada = acaoDe(comando.command);
          return entrada.acao === "criar" ? [] : [...(entrada.camposAfetados ?? [])];
        }),
      );
      // Uma ação posterior pode desfazer o efeito indireto mesmo quando o valor final coincide
      // com o da cópia: ambas precisam ser refeitas na ordem em que a pessoa as pediu.
      for (const campo of efeitos) {
        const ultimaEscrita = soltas.findLastIndex(({ comando }) => campo in comando.changes);
        if (ultimaEscrita < 0) continue;
        // Uma correção pode coincidir com o serviço e ainda ser necessária depois de um
        // movimento que será refeito. Se o movimento foi descartado, nada deve reativá-lo.
        const efeitoAnterior = soltas.slice(0, ultimaEscrita).some(({ comando }) => {
          const entrada = acaoDe(comando.command);
          return (
            entrada.acao !== "criar" &&
            (entrada.camposAfetados ?? []).includes(campo) &&
            Object.keys(comando.changes).some((chave) => necessarios.has(chave))
          );
        });
        if (!(campo in (correcoes ?? {})) || efeitoAnterior) necessarios.add(campo);
      }
      const ultimaPorCampo = new Map<string, number>();
      for (const [indice, { comando }] of soltas.entries()) {
        for (const campo of Object.keys(comando.changes)) ultimaPorCampo.set(campo, indice);
      }
      const grupos: { command: string; changes: Alteracoes; vistos: Campos }[] = [];
      for (const [indice, { comando }] of soltas.entries()) {
        const entrada = acaoDe(comando.command);
        if (entrada.acao === "excluir") continue;
        const command =
          entrada.acao === "criar" ? comandoPara(base.type, "editar") : comando.command;
        let grupoDaAcao = -1;
        for (const [campo, mudanca] of Object.entries(comando.changes)) {
          if (!necessarios.has(campo)) continue;
          const next =
            ultimaPorCampo.get(campo) === indice &&
            (!efeitos.has(campo) || campo in (correcoes ?? {}))
              ? (fields[campo] ?? null)
              : mudanca.next;
          // Com efeito indireto, nenhuma ação atravessa outra na reconstrução.
          let grupo = efeitos.size ? grupoDaAcao : -1;
          for (let i = efeitos.size ? -1 : grupos.length - 1; i >= 0; i--) {
            const anterior = grupos[i] as (typeof grupos)[number];
            if (anterior.command === command) {
              grupo = i;
              break;
            }
            if (campo in anterior.changes) break;
          }
          if (grupo < 0) {
            grupos.push({ command, changes: {}, vistos: {} });
            grupo = grupos.length - 1;
            grupoDaAcao = grupo;
          }
          const escolhido = grupos[grupo] as (typeof grupos)[number];
          escolhido.changes[campo] = { next };
          if (!(campo in escolhido.vistos) && mudanca.seen !== undefined)
            escolhido.vistos[campo] = mudanca.seen;
        }
      }
      const extras: Alteracoes = {};
      for (const campo of Object.keys(correcoes ?? {})) {
        if (necessarios.has(campo) && !ultimaPorCampo.has(campo))
          extras[campo] = { next: fields[campo] ?? null };
      }
      if (Object.keys(extras).length)
        grupos.push({ command: comandoPara(base.type, "editar"), changes: extras, vistos: {} });
      const atuais = { ...iniciais };
      let after = comum.after;
      let primeira = true;
      const mostrados = new Set([...camposExibidos, ...Object.keys(correcoes ?? {})]);
      for (const grupo of grupos) {
        const changes: Alteracoes = {};
        for (const [campo, { next }] of Object.entries(grupo.changes)) {
          // O cartão não autoriza a substituir um campo que não apresentou à pessoa.
          const vistoOriginal = grupo.vistos[campo];
          const seen =
            !mostrados.has(campo) && vistoOriginal !== undefined
              ? vistoOriginal
              : (atuais[campo] ?? null);
          if (seen !== next) changes[campo] = { seen, next };
        }
        if (!Object.keys(changes).length) continue;
        const entrada = acaoDe(grupo.command);
        if (entrada.acao !== "criar") {
          if (entrada.aoRefazer && Object.hasOwn(correcoes ?? {}, entrada.aoRefazer.campo))
            Object.assign(changes, entrada.aoRefazer.ajustar(atuais, changes));
          for (const campo of Object.keys(changes)) {
            for (const acompanhante of entrada.acompanha?.[campo] ?? []) {
              if (!(acompanhante in changes)) {
                const valor = atuais[acompanhante] ?? null;
                changes[acompanhante] = { seen: valor, next: valor };
              }
            }
            if (changes[campo]?.next === null) {
              for (const acompanhante of entrada.limpaAoNulo?.[campo] ?? []) {
                if (!(acompanhante in changes)) {
                  changes[acompanhante] = { seen: atuais[acompanhante] ?? null, next: null };
                }
              }
            }
          }
        }
        after = enfileirar(
          tx,
          {
            entity_id: entityId,
            command: grupo.command,
            observed_version: primeira ? comum.observed_version : null,
            after,
            changes,
          },
          "pendente",
          visto,
        );
        primeira = false;
        for (const [campo, mudanca] of Object.entries(changes)) {
          atuais[campo] = mudanca.next;
          mostrados.add(campo);
        }
        if (entrada.acao !== "criar") {
          if (entrada.projetarEfeitos) {
            const projetados = entrada.projetarEfeitos(atuais, changes);
            for (const campo of entrada.camposAfetados ?? []) {
              if (projetados[campo] !== atuais[campo]) mostrados.add(campo);
            }
            Object.assign(atuais, projetados);
          }
          for (const campo of entrada.camposEfemeros ?? []) atuais[campo] = null;
        }
      }
    }
  }

  /**
   * A mesma operação serve de novo enquanto o servidor não respondeu sobre ela e nada no que
   * iria mudou: se ela já chegou, o recibo volta, e não há dois efeitos. «Anterior desconhecida»
   * só pede operação nova quando a citada saiu da fila: enquanto está nela, sai antes.
   */
  function serveDeNovo(
    pendencia: Pendencia,
    visto: OutroLado | null,
    { horaDoServidor, epoca }: Marcos,
    naFila: readonly Pendencia[],
  ) {
    const { comando, recibo, recusa } = pendencia;
    if (semRecibo(pendencia, horaDoServidor) || versaoRepetida(pendencia, epoca)) return false;
    const outraVersao =
      acaoDe(comando.command).acao === "excluir" &&
      comando.after === null &&
      visto !== null &&
      comando.observed_version !== visto.version;
    const semCitada =
      recusa?.code === "operacao_anterior_desconhecida" &&
      !naFila.some((outra) => outra.comando.operation_id === comando.after);
    return !recibo && !semCitada && !outraVersao;
  }

  function desfazer(recebido: string): Promise<void> {
    const operationId = recebido.toLowerCase();
    return armazem.transacao((tx) => {
      exigir(!encerrado, JA_ENCERRADO);
      const fila = tx.fila();
      const pendencia = fila.find((item) => item.comando.operation_id === operationId);
      exigir(
        pendencia && pendencia.estado === "pendente" && !pendencia.enviada,
        "Só é possível desfazer uma mudança que ainda não foi enviada.",
      );
      exigir(
        !fila.some((item) => item.comando.after === operationId),
        "Há outra mudança apoiada nesta. Desfaça a mais recente primeiro.",
      );
      tx.retirar(operationId);
    });
  }

  function resolver(recebido: string, escolha: Escolha, type?: string): Promise<void> {
    const entityId = recebido.toLowerCase();
    return armazem.transacao((tx) => {
      exigir(!encerrado, JA_ENCERRADO);
      const fila = doRegistro(tx, entityId, type);
      exigir(
        new Set(fila.map((pendencia) => pendencia.type)).size <= 1,
        "Informe o tipo do registro.",
      );
      const tipoDaFila = fila[0]?.type;
      const rascunhos = fila.filter((p) => p.estado === "rascunho");
      const naFila = semRascunho(fila);
      const operacao = "operacao" in escolha ? escolha.operacao : undefined;
      const indicada = naFila.findIndex(
        (p) =>
          p.comando.operation_id === operacao &&
          SEGURAM.has(p.estado) &&
          parteDe(p.comando) !== null,
      );
      const primeira = indicada >= 0 ? indicada : naFila.findIndex((p) => SEGURAM.has(p.estado));
      exigir(primeira >= 0 || rascunhos.length > 0, "Nada neste registro espera escolha.");
      // O que se apoia no que está preso vai junto. O que só veio depois de um rascunho, não.
      const parte = primeira < 0 ? null : parteDe((naFila[primeira] as Pendencia).comando);
      const depoisDaPrimeira = primeira < 0 ? [] : naFila.slice(primeira);
      const comExclusao =
        escolha.tipo === "descartar_exclusao" ||
        (escolha.tipo === "enviar" &&
          escolha.operacao &&
          depoisDaPrimeira.some((p) => acaoDe(p.comando.command).acao === "excluir"));
      const vivas =
        escolha.tipo === "descartar_exclusao" && parte !== null
          ? depoisDaPrimeira.filter(
              (p) =>
                mesmaCadeia([p], parte).length > 0 || p.comando.operation_id === escolha.exclusao,
            )
          : comExclusao
            ? depoisDaPrimeira
            : mesmaCadeia(depoisDaPrimeira, parte);
      if (escolha.tipo === "descartar_exclusao") {
        const [presa] = vivas;
        exigir(presa && presa.comando.operation_id === escolha.operacao, MUDOU);
        const copia = tx.registro(entityId, tipoDaFila);
        exigir(escolha.visto ? !deOutraEpoca(tx, escolha.visto) : !copia, MUDOU);
        const indice = vivas.findIndex((p) => p.comando.operation_id === escolha.exclusao);
        const exclusao = vivas[indice];
        exigir(exclusao && acaoDe(exclusao.comando.command).acao === "excluir", MUDOU);
        // O que veio antes mantém o envelope original, inclusive quando está em dúvida.
        const anteriores = mesmaCadeia(naFila.slice(0, primeira), parte);
        const antes = vivas.slice(0, indice);
        const depois = vivas.slice(indice + 1);
        if (indice > 0) {
          const marcosDaExclusao = tx.marcos();
          const recusaComGarantia =
            !semRecibo(exclusao, marcosDaExclusao.horaDoServidor) &&
            !versaoRepetida(exclusao, marcosDaExclusao.epoca) &&
            ((exclusao.estado === "atencao" && exclusao.recusa?.code === "invalido") ||
              exclusao.recusa?.code === "operacao_anterior_desconhecida");
          const semEfeito =
            exclusao.recibo?.result === "conflict" ||
            exclusao.recibo?.result === "rejected" ||
            recusaComGarantia;
          exigir(
            semEfeito ||
              ((exclusao.estado === "pendente" || exclusao.estado === "conferir") &&
                !exclusao.enviada),
            MUDOU,
          );
        }
        tx.retirar(exclusao.comando.operation_id);
        if (depois.length)
          refazer(tx, entityId, [...anteriores, ...antes], depois, {
            visto: escolha.visto,
            comoNova: false,
          });
        return;
      }
      if (escolha.tipo === "descartar_primeira") {
        const [presa, ...depois] = vivas;
        exigir(presa && presa.comando.operation_id === escolha.operacao, MUDOU);
        const copia = tx.registro(entityId, tipoDaFila);
        exigir(escolha.visto ? !deOutraEpoca(tx, escolha.visto) : !copia, MUDOU);
        // A pessoa descarta apenas a ação recusada; as vontades posteriores são refeitas.
        tx.retirar(presa.comando.operation_id);
        if (depois.length) {
          const anteriores = mesmaCadeia(naFila.slice(0, primeira), parte);
          refazer(tx, entityId, anteriores, depois, { visto: escolha.visto, comoNova: false });
        }
        return;
      }
      if (escolha.tipo === "descartar") {
        // Descartar o que está preso não desfaz o que o servidor já confirmou.
        for (const { comando, estado } of [...rascunhos, ...vivas]) {
          if (estado !== "recebido") tx.retirar(comando.operation_id);
        }
        return;
      }
      const [presa] = vivas;
      exigir(presa, "O registro não existe mais: o rascunho só pode ser descartado.");
      const { visto, correcoes } = escolha;
      if (escolha.tipo === "enviar" && escolha.operacao) {
        exigir(presa.comando.operation_id === escolha.operacao, MUDOU);
      }
      exigir(visto !== undefined, SEM_TELA);
      const copia = copiaDe(tx, entityId, tipoDaFila);
      exigir(visto ? !deOutraEpoca(tx, visto) : !copia, MUDOU);

      const comoNova = escolha.tipo === "enviar_como_nova";
      if (comoNova) {
        const criacaoRecusada =
          acaoDe(presa.comando.command).acao === "criar" && presa.recibo?.code === "invalido";
        exigir(
          presa.estado === "defeito" || criacaoRecusada,
          "Só depois de o serviço recusar este identificador.",
        );
      }
      const aSair = vivas.filter((p) => p.estado !== "recebido");
      const marcos = tx.marcos();
      const mesmas = aSair.every((p) => serveDeNovo(p, visto, marcos, naFila));
      // Excluir assim mesmo: o que o serviço recusou como inválido, ou como outro conteúdo sob o
      // mesmo identificador, sairia igual, seria recusado de novo e seguraria a exclusão.
      const recusadaNaFrente =
        comExclusao &&
        (presa.estado === "atencao" || presa.recusa?.code === "conflito_de_recibo") &&
        acaoDe(presa.comando.command).acao !== "excluir";
      if (comoNova || correcoes || !mesmas || recusadaNaFrente) {
        const anteriores = mesmaCadeia(naFila.slice(0, primeira), parte);
        const camposExibidos =
          presa.estado === "conflito"
            ? (presa.recibo?.conflicts.map(({ field }) => field) ?? [])
            : [];
        refazer(tx, entityId, anteriores, vivas, { visto, correcoes, comoNova, camposExibidos });
        return;
      }
      const agora = relogio.agora();
      for (const solta of aSair) {
        delete solta.recusa;
        const ancora = marcos.horaDoServidor;
        tx.atualizar({ ...solta, estado: "pendente", criadaEm: agora, ancora });
      }
    });
  }

  async function rodadas(): Promise<Resultado> {
    try {
      let resultado: Resultado;
      do {
        pedidaDeNovo = false;
        resultado = await ciclo();
        // Quem pediu durante a rodada pode ter gravado depois de ela olhar a fila.
      } while (pedidaDeNovo && resultado.situacao === "em_dia");
      return encerrado ? ENCERRADO : resultado;
    } finally {
      emCurso = null;
    }
  }

  return {
    registrar,
    adotar,
    sincronizar() {
      if (encerrado) return Promise.resolve(ENCERRADO);
      pedidaDeNovo = true;
      emCurso ??= rodadas();
      return emCurso;
    },
    visao,
    desfazer,
    resolver,
    encerrar() {
      encerrado = true;
    },
  };
}
