/**
 * A porta de dados que grava no aparelho: recebe o armazém e as áreas e não conhece nenhuma
 * delas. Cada envio é uma transação só, com o recibo dentro, e o resultado só volta depois que o
 * armazém confirma. Não há fila, conta nem envio.
 */
import { MENSAGENS_DO_RECIBO as MENSAGENS } from "@app/base/recibo";
import type { Relogio } from "@app/base/relogio";
import { type Fuso, instante } from "@app/base/tempo";
import {
  type AcessoDaArea,
  type AreaDeFora,
  type AreaLocal,
  type CamposDaArea,
  type ComandoDeFora,
  type ComandoLocal,
  type ConsultaDeFora,
  type ConsultaLocal,
  type EscritaDaArea,
  FalhaDaArea,
  type Momento,
  type RegistroDaArea,
} from "@app/sync/area";
import { armazemPersistente, type PortaDoArmazem } from "@app/sync/armazem";
import type { Transacao } from "@app/sync/motor";
import {
  CONTRATO,
  type Comando,
  impressaoDoComando,
  type Recibo,
  type Valor,
} from "@app/sync/protocolo";
import { FalhaDeDados, type Operacao, type PortaDeDados } from "./dados.ts";

const CANAL = "mac";
const TIPO_DO_RECIBO = "recibo";
/** O recibo só serve para reconhecer a repetição de um pedido recente. */
const DIAS_DOS_RECIBOS = 30;
const RECIBOS_PODADOS_POR_GRAVACAO = 50;

const NOME_DO_COMANDO = /^[a-z][A-Za-z]{0,63}$/;
const NOME_DO_CAMPO = /^[a-z][a-z0-9_]{0,63}$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** O armazém falhou ou ficou sem responder: só a releitura diz o que está no disco. */
class FalhaNoDisco extends Error {
  constructor(causa: unknown) {
    super("O armazém não respondeu.", { cause: causa });
  }
}

type Decisao = Pick<Recibo, "result" | "code" | "message" | "version"> &
  Partial<Pick<Recibo, "conflicts" | "last_change">> & {
    /** Presente só quando há o que gravar. `true` quer dizer que falta outro lote. */
    gravar?: () => unknown;
    /** Os campos conferidos do pedido: é deles que sai o que grava junto. */
    campos?: CamposDaArea;
    /** A mudança partiu do que a pessoa via: não juntou nada que ela não tivesse visto. */
    partiuDoVisto?: boolean;
  };

/** O que o recibo guardado precisa para responder à repetição e à operação seguinte. */
interface ReciboGuardado {
  resumo: string;
  tipo: string;
  registro: string;
  partiuDoVisto: boolean;
  recibo: Recibo;
  em: string;
}

const emJson = <T>(valor: T): T => JSON.parse(JSON.stringify(valor)) as T;

const recusado = (code: "invalido" | "nao_encontrado", message?: string): Decisao => ({
  result: "rejected",
  code,
  message: message ?? MENSAGENS[code],
  version: null,
});

const ultimaMudanca = ({ canal, alteradoEm }: RegistroDaArea) => ({
  channel: canal,
  at: alteradoEm,
});

function emConflito(atual: RegistroDaArea, conflicts: Recibo["conflicts"]): Decisao {
  return {
    result: "conflict",
    code: null,
    message: null,
    version: atual.versao,
    conflicts,
    last_change: ultimaMudanca(atual),
  };
}

const iguais = (a: unknown, b: unknown) =>
  impressaoDoComando(a ?? null) === impressaoDoComando(b ?? null);

const objeto = (valor: unknown): valor is Record<string, unknown> =>
  typeof valor === "object" && valor !== null && !Array.isArray(valor);

/** A área de fora não conhece a falha da tela: aqui a recusa dela passa a ser uma. */
const paraATela = (erro: unknown) =>
  erro instanceof FalhaDaArea ? new FalhaDeDados(erro.codigo, erro.message) : erro;

/** As regras do envelope de `sync/v1`, como o serviço as aplica antes de olhar o comando. */
function envelopeDe(operacao: Operacao): Comando {
  const recusar = (): never => {
    throw new FalhaDeDados("invalido", MENSAGENS.invalido);
  };
  let lido: unknown;
  try {
    // O que viajaria até o serviço: `undefined` some e o que não é JSON não entra.
    lido = emJson(operacao);
  } catch {
    return recusar();
  }
  if (!objeto(lido)) return recusar();
  const { contract, command, operation_id, entity_id, observed_version, after, changes } = lido;
  const id = (valor: unknown) => typeof valor === "string" && ID.test(valor);
  const campos = objeto(changes) ? Object.entries(changes) : null;
  if (
    contract !== CONTRATO ||
    typeof command !== "string" ||
    !NOME_DO_COMANDO.test(command) ||
    !id(operation_id) ||
    !id(entity_id) ||
    !(
      observed_version === null ||
      (Number.isInteger(observed_version) && (observed_version as number) >= 1)
    ) ||
    !(after === null || id(after)) ||
    !campos ||
    campos.length > 64 ||
    !campos.every(
      ([nome, mudanca]) =>
        NOME_DO_CAMPO.test(nome) &&
        objeto(mudanca) &&
        Object.hasOwn(mudanca, "next") &&
        Object.keys(mudanca).every((chave) => chave === "seen" || chave === "next"),
    )
  )
    return recusar();
  try {
    instante(lido.created_at as string);
  } catch {
    return recusar();
  }
  return lido as unknown as Comando;
}

/** Reconhece o mesmo envelope sem guardar de novo o texto que a pessoa escreveu. */
function resumoDe(texto: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < texto.length; i++) {
    const letra = texto.charCodeAt(i);
    a = Math.imul(a ^ letra, 2654435761);
    b = Math.imul(b ^ letra, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${texto.length}:${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}

function escritaSobre(transacao: Transacao): EscritaDaArea {
  const daArea = (tipo: string) => {
    if (tipo === TIPO_DO_RECIBO) throw new Error("O tipo `recibo` não é de área nenhuma.");
    return tipo;
  };
  return {
    registro: (tipo, id) => transacao.registro(id, daArea(tipo)),
    registros: (tipo) => {
      daArea(tipo);
      return transacao.registros().filter((registro) => registro.type === tipo);
    },
    // A ponte só leva JSON.
    gravar: (registro) => {
      daArea(registro.type);
      transacao.gravar(emJson(registro));
    },
    apagar: (tipo, id) => transacao.apagar(id, daArea(tipo)),
  };
}

function reciboGuardado(transacao: Transacao, operacao: string): ReciboGuardado | undefined {
  return transacao.registro(operacao, TIPO_DO_RECIBO)?.fields as unknown as
    | ReciboGuardado
    | undefined;
}

function repetido(transacao: Transacao, operacao: string, resumo: string): Recibo | undefined {
  const guardado = reciboGuardado(transacao, operacao);
  if (!guardado) return;
  if (guardado.resumo !== resumo)
    throw new FalhaDeDados("conflito_de_recibo", MENSAGENS.conflito_de_recibo);
  return guardado.recibo;
}

function conferir(
  comando: ComandoLocal,
  valores: CamposDaArea,
): { campos: CamposDaArea } | { motivo?: string } {
  const lido = comando.campos?.safeParse(valores);
  if (!lido?.success || Object.keys(valores).some((nome) => !Object.hasOwn(lido.data, nome)))
    return {};
  const motivo = comando.regra?.(lido.data);
  return motivo ? { motivo } : { campos: lido.data };
}

/** A mesma ordem de perguntas do executor do serviço, para os dois responderem igual. */
function decidir(
  escrita: EscritaDaArea,
  envelope: Pick<Comando, "changes" | "entity_id">,
  comando: ComandoLocal,
  momento: Momento,
  versaoObservada: number | null,
  anteriorLimpa: boolean,
): Decisao {
  const { changes, entity_id: id } = envelope;
  const nomes = Object.keys(changes);
  const valores = Object.fromEntries(nomes.map((nome) => [nome, changes[nome]?.next]));
  const { entidade } = comando;
  if (comando.operacao === "esvaziar") {
    const { esvaziar } = comando;
    if (versaoObservada !== null || nomes.length || !esvaziar) return recusado("invalido");
    return {
      result: "applied",
      code: null,
      message: null,
      version: null,
      gravar: () => esvaziar(escrita, momento),
      campos: {},
    };
  }
  const atual = entidade.ler(escrita, id, momento);
  const partiuDoVisto =
    comando.operacao === "criar" || (anteriorLimpa && atual?.versao === versaoObservada);
  const alteracao = (versao: number, campos: CamposDaArea) => ({
    versao,
    campos,
    agora: momento.agora,
    fuso: momento.fuso,
    canal: CANAL,
  });
  const aplicado = (version: number, campos: CamposDaArea, gravar: () => void): Decisao => ({
    campos,
    result: "applied",
    code: null,
    message: null,
    version,
    gravar,
    partiuDoVisto,
  });
  const impedimento = (campos: CamposDaArea): Decisao | null => {
    const impedido = comando.impedimento?.(escrita, id, campos, momento);
    if (!impedido) return null;
    if ("conflito" in impedido) {
      return {
        result: "conflict",
        code: null,
        message: null,
        version: atual?.versao ?? null,
        conflicts: [{ field: impedido.conflito }],
        last_change: atual ? ultimaMudanca(atual) : null,
      };
    }
    return { result: "rejected", ...impedido, version: null };
  };

  if (comando.operacao === "criar") {
    // O registro excluído continua guardado: recriá-lo faria a versão voltar a 1.
    if (versaoObservada !== null || atual || escrita.registro(entidade.tipo, id))
      return recusado("invalido");
    const lido = conferir(comando, valores);
    if (!("campos" in lido)) return recusado("invalido", lido.motivo);
    return (
      impedimento(lido.campos) ??
      aplicado(1, lido.campos, () => entidade.inserir(escrita, id, alteracao(1, lido.campos)))
    );
  }

  if (!atual) return recusado("nao_encontrado");
  if (versaoObservada === null) return recusado("invalido");
  const versao = atual.versao + 1;

  if (comando.operacao === "excluir") {
    if (nomes.length) return recusado("invalido");
    if (!partiuDoVisto) return emConflito(atual, []);
    return (
      impedimento({}) ??
      aplicado(versao, {}, () => entidade.remover(escrita, id, alteracao(versao, {})))
    );
  }

  if (comando.versaoExata && !partiuDoVisto) return emConflito(atual, []);
  if (!nomes.length || nomes.some((nome) => !Object.hasOwn(changes[nome] ?? {}, "seen")))
    return recusado("invalido");
  const lido = conferir(comando, valores);
  if (!("campos" in lido)) return recusado("invalido", lido.motivo);
  if (comando.jaCumprido?.(atual, lido.campos))
    return { result: "applied", code: null, message: null, version: atual.versao };
  if (comando.semJuncao && !partiuDoVisto) {
    return {
      ...emConflito(atual, []),
      code: "versao_antiga",
      message: MENSAGENS.versao_antiga,
    };
  }
  const conflitos: Recibo["conflicts"] = (comando.semJuncao ? [] : nomes)
    .filter(
      (nome) =>
        !iguais(atual.campos[nome], changes[nome]?.seen) &&
        !iguais(atual.campos[nome], lido.campos[nome]),
    )
    .map((nome) =>
      comando.sigilosos?.includes(nome)
        ? { field: nome }
        : { field: nome, current: atual.campos[nome] as Valor },
    );
  conflitos.push(...(comando.conflitosAdicionais?.(atual, lido.campos) ?? []));
  if (conflitos.length) return emConflito(atual, conflitos);
  if (!partiuDoVisto && comando.exigeVersaoVista?.(lido.campos)) return emConflito(atual, []);
  return (
    impedimento(lido.campos) ??
    aplicado(versao, lido.campos, () =>
      entidade.atualizar(escrita, id, alteracao(versao, lido.campos)),
    )
  );
}

function seguinte(
  transacao: Transacao,
  escrita: EscritaDaArea,
  envelope: Comando,
  comando: ComandoLocal,
  momento: Momento,
): Decisao {
  if (envelope.after === null)
    return decidir(escrita, envelope, comando, momento, envelope.observed_version, true);
  const previa = reciboGuardado(transacao, envelope.after);
  if (!previa) {
    throw new FalhaDeDados(
      "operacao_anterior_desconhecida",
      MENSAGENS.operacao_anterior_desconhecida,
    );
  }
  if (previa.tipo !== comando.entidade.tipo || previa.registro !== envelope.entity_id)
    return recusado("invalido");
  if (previa.recibo.result !== "applied") {
    const atual = comando.entidade.ler(escrita, envelope.entity_id, momento);
    return {
      result: "conflict",
      code: "operacao_anterior_sem_efeito",
      message: MENSAGENS.operacao_anterior_sem_efeito,
      version: atual?.versao ?? null,
      last_change: atual ? ultimaMudanca(atual) : null,
    };
  }
  return decidir(escrita, envelope, comando, momento, previa.recibo.version, previa.partiuDoVisto);
}

/** Decide o comando inteiro antes de gravar qualquer parte dele. */
function comJuntos(
  escrita: EscritaDaArea,
  comandos: ReadonlyMap<string, ComandoLocal>,
  id: string,
  comando: ComandoLocal,
  decisao: Decisao,
  momento: Momento,
): Decisao {
  const { gravar, campos } = decisao;
  if (!gravar || !comando.junto) return decisao;
  const gravacoes = [gravar];
  // Cada um lê o que estava antes: no mesmo registro, o último apagaria o que veio antes.
  const registros = new Set([`${comando.entidade.tipo}~${id}`]);
  for (const pedido of comando.junto(escrita, id, campos ?? {}, momento)) {
    const outro = comandos.get(pedido.command);
    // Em cadeia, um comando poderia voltar a si mesmo.
    // Nem esvaziar, que pode pedir mais de uma transação.
    if (!outro || outro.junto || outro.operacao === "esvaziar")
      throw new Error(`"${pedido.command}" não pode gravar junto de outro comando.`);
    const registro = `${outro.entidade.tipo}~${pedido.entity_id}`;
    if (registros.has(registro))
      throw new Error(`"${pedido.command}" grava o mesmo registro duas vezes.`);
    registros.add(registro);
    const dele = decidir(
      escrita,
      emJson<Pick<Comando, "changes" | "entity_id">>(pedido),
      outro,
      momento,
      pedido.observed_version,
      true,
    );
    if (dele.result !== "applied") {
      return { result: dele.result, code: dele.code, message: dele.message, version: null };
    }
    if (dele.gravar) gravacoes.push(dele.gravar);
  }
  return {
    ...decisao,
    gravar: () => {
      for (const parte of gravacoes) parte();
    },
  };
}

function podarRecibos(transacao: Transacao, agora: Momento["agora"]) {
  const limite = new Date(Date.parse(agora) - DIAS_DOS_RECIBOS * 24 * 60 * 60 * 1000).toISOString();
  transacao
    .registros()
    .filter(({ type, fields }) => type === TIPO_DO_RECIBO && String(fields.em) < limite)
    .slice(0, RECIBOS_PODADOS_POR_GRAVACAO)
    .forEach(({ entity_id }) => {
      transacao.apagar(entity_id, TIPO_DO_RECIBO);
    });
}

function executar(
  transacao: Transacao,
  envelope: Comando,
  comandos: ReadonlyMap<string, ComandoLocal>,
  comando: ComandoLocal,
  resumo: string,
  momento: Momento,
): Recibo | null {
  const anterior = repetido(transacao, envelope.operation_id, resumo);
  if (anterior) return anterior;
  const escrita = escritaSobre(transacao);
  const decisao = comJuntos(
    escrita,
    comandos,
    envelope.entity_id,
    comando,
    seguinte(transacao, escrita, envelope, comando, momento),
    momento,
  );
  let numero: number | null = null;
  if (decisao.gravar) {
    // Um lote de esvaziar fica gravado sem recibo; o último leva o recibo do pedido inteiro.
    if (decisao.gravar() === true) return null;
    numero = numerar(transacao);
  }
  return guardarRecibo(
    transacao,
    envelope,
    resumo,
    momento,
    decisao,
    numero,
    comando.entidade.tipo,
  );
}

/** O número da mudança, um a mais que o último gravado. */
function numerar(transacao: Transacao): number {
  const { metadados } = transacao.marcos();
  const numero = Number(metadados?.mudanca ?? 0) + 1;
  transacao.marcar({ metadados: { ...metadados, mudanca: numero } });
  return numero;
}

function guardarRecibo(
  transacao: Transacao,
  envelope: Comando,
  resumo: string,
  momento: Momento,
  decisao: Decisao,
  numero: number | null,
  tipo: string,
): Recibo {
  const recibo = emJson<Recibo>({
    contract: CONTRATO,
    operation_id: envelope.operation_id,
    entity_id: envelope.entity_id,
    result: decisao.result,
    code: decisao.code,
    message: decisao.message,
    version: decisao.version,
    change_number: numero,
    recorded_at: momento.agora,
    conflicts: decisao.conflicts ?? [],
    last_change: decisao.last_change ?? null,
  });
  const guardado: ReciboGuardado = {
    resumo,
    tipo,
    registro: envelope.entity_id,
    partiuDoVisto: decisao.partiuDoVisto ?? false,
    recibo,
    em: momento.agora,
  };
  podarRecibos(transacao, momento.agora);
  transacao.gravar({
    type: TIPO_DO_RECIBO,
    entity_id: envelope.operation_id,
    version: 1,
    fields: guardado as unknown as Record<string, Valor>,
  });
  return recibo;
}

/**
 * A versão sobre a qual a área de fora decide: a que a tela viu, ou a que a operação anterior
 * deixou. Anterior sem efeito recusa a seguinte, como nas áreas da cópia.
 */
function versaoDeFora(
  transacao: Transacao,
  envelope: Comando,
  tipo: string,
): { observada: number | null } | { decisao: Decisao } {
  if (envelope.after === null) return { observada: envelope.observed_version };
  const previa = reciboGuardado(transacao, envelope.after);
  if (!previa) {
    throw new FalhaDeDados(
      "operacao_anterior_desconhecida",
      MENSAGENS.operacao_anterior_desconhecida,
    );
  }
  if (previa.tipo !== tipo || previa.registro !== envelope.entity_id)
    return { decisao: recusado("invalido") };
  if (previa.recibo.result !== "applied") {
    return {
      decisao: {
        result: "conflict",
        code: "operacao_anterior_sem_efeito",
        message: MENSAGENS.operacao_anterior_sem_efeito,
        version: null,
      },
    };
  }
  return { observada: previa.recibo.version };
}

/** Junta o que as áreas declaram. Nome repetido é erro de montagem, e não a última que vence. */
function porNome<T>(areas: readonly Readonly<Record<string, T>>[]): Map<string, T> {
  const todos = new Map<string, T>();
  for (const area of areas) {
    for (const [nome, item] of Object.entries(area)) {
      if (todos.has(nome)) throw new Error(`Duas áreas declaram "${nome}".`);
      todos.set(nome, item);
    }
  }
  return todos;
}

export function abrirDadosLocais({
  conta,
  armazem: porta,
  areas,
  deFora = [],
  relogio,
  fuso,
}: {
  /** Prende o que a tela guarda no aparelho. Não há conta no serviço. */
  conta: string;
  armazem: PortaDoArmazem;
  areas: readonly AreaLocal[];
  /** As que guardam o dado fora da cópia, como as notas em arquivos. */
  deFora?: readonly AreaDeFora[];
  relogio: Relogio;
  fuso: () => Fuso;
}): PortaDeDados {
  const consultas = porNome<ConsultaLocal>(areas.map((area) => area.consultas));
  const comandos = porNome<ComandoLocal>(areas.map((area) => area.comandos));
  const consultasDeFora = porNome<ConsultaDeFora>(deFora.map((area) => area.consultas));
  const comandosDeFora = porNome<ComandoDeFora>(deFora.map((area) => area.comandos));
  porNome<unknown>([Object.fromEntries(consultas), Object.fromEntries(consultasDeFora)]);
  porNome<unknown>([Object.fromEntries(comandos), Object.fromEntries(comandosDeFora)]);
  const disco = async <T>(pedido: () => Promise<T>) => {
    try {
      return await pedido();
    } catch (erro) {
      throw new FalhaNoDisco(erro);
    }
  };
  // Sem `copiaRasa`, cada pedido percorreria também os registros das outras áreas.
  const armazem = armazemPersistente(
    conta,
    {
      carregar: () => disco(() => porta.carregar()),
      gravar: (revisao, alteracoes) => disco(() => porta.gravar(revisao, alteracoes)),
    },
    { copiaRasa: true },
  );
  const momento = (): Momento => ({ agora: relogio.agora(), fuso: fuso() });
  const acesso: AcessoDaArea = {
    async transacao(trabalho) {
      try {
        return await armazem.transacao((transacao) => trabalho(escritaSobre(transacao)));
      } catch (erro) {
        if (!(erro instanceof FalhaNoDisco)) throw erro;
        throw new FalhaDeDados("falha_no_disco", "Não foi possível acessar os dados deste Mac.");
      }
    },
  };
  /** Um envio de fora por vez: entre perguntar pelo recibo e guardá-lo há espera. */
  let filaDeFora: Promise<unknown> = Promise.resolve();
  async function enviarDeFora(
    envelope: Comando,
    comando: ComandoDeFora,
    resumo: string,
  ): Promise<Recibo> {
    const agora = momento();
    const antes = await armazem.transacao((transacao) => {
      const anterior = repetido(transacao, envelope.operation_id, resumo);
      return anterior ? { anterior } : { versao: versaoDeFora(transacao, envelope, comando.tipo) };
    });
    if (antes.anterior) return antes.anterior;
    const { versao } = antes;
    const decisao: Decisao & { mudou?: boolean } =
      "decisao" in versao
        ? versao.decisao
        : await comando.executar(
            acesso,
            {
              entity_id: envelope.entity_id,
              observed_version: versao.observada,
              changes: envelope.changes,
            },
            agora,
          );
    return armazem.transacao((transacao) => {
      const numero = decisao.mudou ? numerar(transacao) : null;
      return guardarRecibo(transacao, envelope, resumo, agora, decisao, numero, comando.tipo);
    });
  }

  return {
    conta,
    async consultar(nome, parametros = {}, opcoes) {
      opcoes?.sinal?.throwIfAborted();
      const externa = consultasDeFora.get(nome);
      if (externa) {
        const entrada = externa.entrada.safeParse(parametros);
        if (!entrada.success) throw new FalhaDeDados("invalido", MENSAGENS.invalido);
        const resposta = await externa
          .responder(acesso, entrada.data, momento())
          .catch((erro: unknown) => {
            throw paraATela(erro);
          });
        if (resposta === null || resposta === undefined)
          throw new FalhaDeDados("nao_encontrado", MENSAGENS.nao_encontrado);
        return resposta;
      }
      const consulta = consultas.get(nome);
      if (!consulta) throw new FalhaDeDados("nao_encontrado", MENSAGENS.nao_encontrado);
      const entrada = consulta.entrada.safeParse(parametros);
      if (!entrada.success) throw new FalhaDeDados("invalido", MENSAGENS.invalido);
      const agora = momento();
      let linhas: unknown;
      try {
        linhas = await armazem.transacao((transacao) =>
          consulta.carregar(escritaSobre(transacao), entrada.data, agora),
        );
      } catch (erro) {
        if (!(erro instanceof FalhaNoDisco)) throw erro;
        throw new FalhaDeDados("falha_no_disco", "Não foi possível abrir os dados neste Mac.");
      }
      const montado = await consulta.montar(linhas, entrada.data, agora);
      if (montado === null || montado === undefined)
        throw new FalhaDeDados("nao_encontrado", MENSAGENS.nao_encontrado);
      return montado;
    },
    async enviar(operacao) {
      const envelope = envelopeDe(operacao);
      const externo = comandosDeFora.get(envelope.command);
      const comando = comandos.get(envelope.command);
      if (!comando && !externo) throw new FalhaDeDados("invalido", MENSAGENS.invalido);
      const resumo = resumoDe(impressaoDoComando(envelope));
      if (externo) {
        const envio = filaDeFora.then(() => enviarDeFora(envelope, externo, resumo));
        filaDeFora = envio.catch(() => undefined);
        try {
          return await envio;
        } catch (erro) {
          if (!(erro instanceof FalhaNoDisco)) throw paraATela(erro);
          throw new FalhaDeDados(
            "falha_no_disco",
            "Não foi possível salvar neste Mac. Tente de novo.",
          );
        }
      }
      // A hora do pedido vale para todos os lotes: o que se excluir depois dele fica.
      let pedidoEm: Momento | undefined;
      try {
        let recibo: Recibo | null = null;
        while (!recibo) {
          recibo = await armazem.transacao((transacao) => {
            pedidoEm ??= momento();
            return executar(
              transacao,
              envelope,
              comandos,
              comando as ComandoLocal,
              resumo,
              pedidoEm,
            );
          });
        }
        return recibo;
      } catch (erro) {
        if (!(erro instanceof FalhaNoDisco)) throw erro;
        // Sem resposta, o disco é quem diz: a transação seguinte o relê.
        const gravado = await armazem
          .transacao((transacao) => repetido(transacao, envelope.operation_id, resumo))
          .catch(() => undefined);
        if (gravado) return gravado;
        throw new FalhaDeDados(
          "falha_no_disco",
          "Não foi possível salvar neste Mac. Tente de novo.",
        );
      }
    },
  };
}
