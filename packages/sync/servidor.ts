/**
 * A lógica do servidor em memória: recibo por titular e operação, diário numerado por
 * titular (ADR 0018), época do diário e prazo de retenção. É o par do motor nesta prova;
 * o servidor de verdade é de `packages/servidor`, e um teste compara os dois.
 */

import type { Relogio } from "@app/base/relogio";
import {
  bytesDe,
  type Campos,
  type Catalogo,
  CONTRATO,
  type Comando,
  LIMITES,
  type Mudanca,
  type PedidoDeEnvio,
  type PedidoDeRecebimento,
  type PedidoRecusado,
  type Recibo,
  type Recusa,
  type RespostaDeEnvio,
  type RespostaDeRecebimento,
  type Valor,
} from "./protocolo.ts";

export interface RegistroDoServidor {
  type: string;
  entity_id: string;
  version: number;
  fields: Campos;
  /** Excluído fica só o identificador, para uma criação atrasada não o trazer de volta. */
  apagado: boolean;
  ultima: { channel: string; at: string };
}

interface ReciboGuardado {
  impressao: string;
  recibo: Recibo;
  /** Aplicado sobre a versão que a pessoa via, sem juntar mudança que ela não viu. */
  limpo: boolean;
  /** O tipo do registro, que uma operação apoiada nesta precisa repetir. */
  tipo: string | undefined;
}

interface Anotacao {
  number: number;
  entity_id: string;
  at: string;
}

interface Conta {
  registros: Record<string, RegistroDoServidor>;
  recibos: Record<string, ReciboGuardado>;
  diario: Anotacao[];
  contador: number;
  /** Maior número já apagado do diário. Cursor anterior a ele venceu. */
  podadoAte: number;
  efeitos: string[];
}

export interface Copia {
  contas: Record<string, Conta>;
}

export interface ServidorEmMemoria {
  abrirSessao(titular: string, canal?: string): string;
  revogarSessao(token: string): void;
  enviar(token: string, pedido: PedidoDeEnvio): RespostaDeEnvio;
  receber(token: string, pedido: PedidoDeRecebimento): RespostaDeRecebimento;
  /** Apaga recibos e anotações do diário além do prazo. */
  limpar(): void;
  copiar(): Copia;
  /** Volta os dados para a cópia e abre uma época nova. Sessões não voltam. */
  restaurar(copia: Copia): void;
  /** Para os testes observarem o resultado. */
  registros(titular: string): RegistroDoServidor[];
  recibo(titular: string, operationId: string): Recibo | undefined;
  /** As operações que mudaram dados, na ordem. */
  efeitos(titular: string): string[];
}

export interface OpcoesDoServidor {
  relogio: Relogio;
  catalogo: Catalogo;
  /**
   * A leitura do módulo sobre os valores que o comando traz: devolve o que gravar, com os
   * padrões da criação preenchidos, ou nulo para recusar, inclusive campo que ele não conhece.
   */
  ler(command: string, valores: Campos): Campos | null;
  tamanhoDaPagina?: number;
  diasDeRetencao?: number;
}

function ordenado(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(ordenado);
  if (valor === null || typeof valor !== "object") return valor;
  return Object.fromEntries(
    Object.keys(valor)
      .sort()
      .map((chave) => [chave, ordenado((valor as Record<string, unknown>)[chave])]),
  );
}

const impressao = (comando: Comando) => JSON.stringify(ordenado(comando));

const recusa = (code: Recusa["code"]): Recusa => ({ code, message: code });
/** O formato de identificador do contrato: UUID, em minúsculas. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** Bytes reservados para o que envolve as mudanças numa página. */
const FOLGA_DA_PAGINA = 1024;

export function criarServidorEmMemoria({
  relogio,
  catalogo,
  ler,
  tamanhoDaPagina = LIMITES.paginaDeMudancas,
  diasDeRetencao = LIMITES.diasDeRetencao,
}: OpcoesDoServidor): ServidorEmMemoria {
  let contas: Record<string, Conta> = {};
  const sessoes = new Map<string, { titular: string; canal: string }>();
  let sessoesAbertas = 0;
  let epoca = 1;

  function conta(titular: string): Conta {
    contas[titular] ??= {
      registros: {},
      recibos: {},
      diario: [],
      contador: 0,
      podadoAte: 0,
      efeitos: [],
    };
    return contas[titular];
  }

  const vivos = (titular: string) =>
    Object.values(conta(titular).registros).filter((registro) => !registro.apagado);

  function processar(dados: Conta, comando: Comando, canal: string): Recibo | Recusa {
    const { operation_id, entity_id, after, observed_version } = comando;
    // O que o contrato do envelope recusa, e o comando que ninguém declarou: sem recibo.
    const identificadores = [operation_id, entity_id, ...(after === null ? [] : [after])];
    if (!identificadores.every((id) => UUID.test(id))) return recusa("invalido");
    if (
      observed_version !== null &&
      !(Number.isInteger(observed_version) && observed_version > 0)
    ) {
      return recusa("invalido");
    }
    const entrada = catalogo[comando.command];
    if (!entrada) return recusa("invalido");

    const marca = impressao(comando);
    const guardado = dados.recibos[operation_id];
    if (guardado) {
      return guardado.impressao === marca ? guardado.recibo : recusa("conflito_de_recibo");
    }
    const anterior = after === null ? undefined : dados.recibos[after];
    // Recibo é definitivo: dá-lo agora perderia a edição quando a primeira chegasse.
    if (after !== null && !anterior) return recusa("operacao_anterior_desconhecida");

    const agora = relogio.agora();
    const registro = dados.registros[entity_id];
    const vivo = registro && !registro.apagado && registro.type === entrada.type ? registro : null;

    function responder(resultado: Partial<Recibo> & Pick<Recibo, "result">, limpo = false): Recibo {
      const recibo: Recibo = {
        contract: CONTRATO,
        operation_id,
        entity_id,
        code: null,
        message: resultado.code ?? null,
        version: null,
        change_number: null,
        recorded_at: agora,
        conflicts: [],
        last_change: null,
        ...resultado,
      };
      const tipo = entrada?.type;
      dados.recibos[operation_id] = { impressao: marca, recibo, limpo, tipo };
      return recibo;
    }

    function gravar(novo: Omit<RegistroDoServidor, "version" | "ultima">, limpo: boolean) {
      const version = (registro?.version ?? 0) + 1;
      dados.registros[entity_id] = { ...novo, version, ultima: { channel: canal, at: agora } };
      dados.contador++;
      dados.diario.push({ number: dados.contador, entity_id, at: agora });
      dados.efeitos.push(operation_id);
      return responder({ result: "applied", version, change_number: dados.contador }, limpo);
    }

    const recusado = (code: "invalido" | "nao_encontrado") =>
      responder({ result: "rejected", code });
    const emConflito = (conflicts: Recibo["conflicts"]) =>
      responder({
        result: "conflict",
        version: (vivo as RegistroDoServidor).version,
        conflicts,
        last_change: (vivo as RegistroDoServidor).ultima,
      });

    // A citada tem de ser do mesmo registro, por tipo e identificador. O aparelho não importa.
    if (anterior && (anterior.recibo.entity_id !== entity_id || anterior.tipo !== entrada.type)) {
      return recusado("invalido");
    }
    if (anterior && anterior.recibo.result !== "applied") {
      return responder({
        result: "conflict",
        code: "operacao_anterior_sem_efeito",
        version: vivo?.version ?? null,
        last_change: vivo?.ultima ?? null,
      });
    }

    // Com `after`, vale só a versão que a anterior produziu, e só se ela não juntou mudança
    // que a pessoa não tinha visto. Sem `after`, a versão que a pessoa via.
    const versaoObservada = anterior ? anterior.recibo.version : observed_version;
    const nomes = Object.keys(comando.changes);
    const valores = Object.fromEntries(nomes.map((nome) => [nome, comando.changes[nome]?.next]));
    const viu = (anterior?.limpo ?? true) && vivo?.version === versaoObservada;

    if (entrada.acao === "criar") {
      // Identificador usado uma vez não volta, mesmo excluído.
      if (versaoObservada !== null || registro) return recusado("invalido");
      const campos = ler(comando.command, valores as Campos);
      if (!campos) return recusado("invalido");
      return gravar({ type: entrada.type, entity_id, fields: campos, apagado: false }, true);
    }
    // Antes de validar qualquer coisa: inexistente e de outra conta respondem igual.
    if (!vivo) return recusado("nao_encontrado");
    if (versaoObservada === null) return recusado("invalido");

    if (entrada.acao === "excluir") {
      if (nomes.length > 0) return recusado("invalido");
      if (!viu) return emConflito([]);
      return gravar({ ...vivo, fields: {}, apagado: true }, true);
    }

    if (
      !nomes.length ||
      nomes.some((nome) => !Object.hasOwn(comando.changes[nome] ?? {}, "seen"))
    ) {
      return recusado("invalido");
    }
    const lidos = ler(comando.command, valores as Campos);
    if (!lidos) return recusado("invalido");
    const atual = (campo: string): Valor => vivo.fields[campo] ?? null;
    const conflicts = nomes
      .filter((nome) => {
        const { seen } = comando.changes[nome] ?? {};
        return atual(nome) !== seen && atual(nome) !== lidos[nome];
      })
      .map((field) => ({ field, current: atual(field) }));
    if (conflicts.length > 0) return emConflito(conflicts);
    // Valor repetido também grava e sobe a versão, como no serviço.
    return gravar({ ...vivo, fields: { ...vivo.fields, ...lidos } }, viu);
  }

  function pagina(dados: Conta, cursor: string | null) {
    const [marcaDaEpoca, numero, depoisDe] =
      cursor === null ? [`${epoca}`, undefined, ""] : cursor.split(":");
    const desde = numero === undefined ? dados.contador : Number(numero);
    if (marcaDaEpoca !== `${epoca}` || desde < dados.podadoAte || desde > dados.contador) {
      return null;
    }

    function mudanca(entityId: string): Mudanca {
      const { type, entity_id, version, fields, apagado } = dados.registros[
        entityId
      ] as RegistroDoServidor;
      return apagado
        ? { type, entity_id, version, operation: "delete" }
        : { type, entity_id, version, operation: "upsert", fields };
    }

    // O que sobra do teto depois de tudo o que envolve as mudanças na resposta.
    let bytes = FOLGA_DA_PAGINA;
    const escolhidas = new Map<string, Mudanca>();
    /** Põe o registro na página, se couber. Um sozinho sempre cabe. */
    function caber(entityId: string) {
      if (escolhidas.has(entityId)) return true;
      const nova = mudanca(entityId);
      const comEsta = bytes + bytesDe(nova) + 1;
      if (escolhidas.size > 0 && comEsta > LIMITES.bytesPorPagina) return false;
      if (escolhidas.size >= tamanhoDaPagina) return false;
      bytes = comEsta;
      escolhidas.set(entityId, nova);
      return true;
    }

    if (depoisDe !== undefined) {
      // Carga completa, por identificador. O que mudar no meio volta pelo diário depois.
      const restantes = Object.values(dados.registros)
        .filter((registro) => !registro.apagado && registro.entity_id > depoisDe)
        .map((registro) => registro.entity_id)
        .sort();
      let postos = 0;
      while (postos < restantes.length && caber(restantes[postos] as string)) postos++;
      const has_more = postos < restantes.length;
      return {
        snapshot: true,
        changes: [...escolhidas.values()],
        cursor: has_more ? `${epoca}:${desde}:${restantes[postos - 1]}` : `${epoca}:${desde}`,
        has_more,
      };
    }

    const restantes = dados.diario.filter((anotacao) => anotacao.number > desde);
    let postas = 0;
    while (postas < restantes.length && caber((restantes[postas] as Anotacao).entity_id)) postas++;
    return {
      snapshot: false,
      changes: [...escolhidas.values()],
      cursor: `${epoca}:${restantes[postas - 1]?.number ?? desde}`,
      has_more: postas < restantes.length,
    };
  }

  function semSessao(request_id: string): PedidoRecusado {
    return { contract: CONTRATO, request_id, error: recusa("sem_sessao") };
  }

  return {
    abrirSessao(titular, canal = "mac") {
      const token = `sessao-${++sessoesAbertas}`;
      sessoes.set(token, { titular, canal });
      return token;
    },
    revogarSessao(token) {
      sessoes.delete(token);
    },
    enviar(token, pedido) {
      const { request_id, epoch, commands } = pedido;
      const sessao = sessoes.get(token);
      if (!sessao) return semSessao(request_id);
      // O corpo é medido antes de qualquer comando: grande demais não é tratado em parte.
      if (commands.length > LIMITES.comandosPorLote || bytesDe(pedido) > LIMITES.bytesPorLote) {
        return { contract: CONTRATO, request_id, error: recusa("limite") };
      }
      // Sem recibo: o cliente busca de novo, descobre a época e confere o que depende dela.
      if (epoch !== `${epoca}`) {
        return { contract: CONTRATO, request_id, error: recusa("indisponivel") };
      }
      const dados = conta(sessao.titular);
      return {
        contract: CONTRATO,
        request_id,
        server_time: relogio.agora(),
        epoch: `${epoca}`,
        results: commands.map((comando) => {
          const saida = processar(dados, comando, sessao.canal);
          const { operation_id } = comando;
          return "result" in saida
            ? { operation_id, receipt: saida }
            : { operation_id, error: saida };
        }),
      };
    },
    receber(token, { request_id, cursor }) {
      const sessao = sessoes.get(token);
      if (!sessao) return semSessao(request_id);
      const comum = {
        contract: CONTRATO,
        request_id,
        server_time: relogio.agora(),
        epoch: `${epoca}`,
      } as const;
      const achado = pagina(conta(sessao.titular), cursor);
      return achado
        ? { ...comum, status: "ok", ...achado }
        : { ...comum, status: "cursor_expired" };
    },
    limpar() {
      const corte = Date.parse(relogio.agora()) - diasDeRetencao * 24 * 60 * 60 * 1000;
      const vencido = (at: string) => Date.parse(at) < corte;
      for (const dados of Object.values(contas)) {
        for (const [operacao, { recibo }] of Object.entries(dados.recibos)) {
          if (vencido(recibo.recorded_at)) delete dados.recibos[operacao];
        }
        for (const anotacao of dados.diario) {
          if (vencido(anotacao.at)) dados.podadoAte = anotacao.number;
        }
        dados.diario = dados.diario.filter((anotacao) => anotacao.number > dados.podadoAte);
      }
    },
    copiar: () => ({ contas: structuredClone(contas) }),
    restaurar(copia) {
      contas = structuredClone(copia.contas);
      epoca++;
    },
    registros: (titular) => structuredClone(vivos(titular)),
    recibo: (titular, operationId) => structuredClone(conta(titular).recibos[operationId]?.recibo),
    efeitos: (titular) => [...conta(titular).efeitos],
  };
}
