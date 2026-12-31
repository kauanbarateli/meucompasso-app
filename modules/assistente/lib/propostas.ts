/**
 * Ações propostas (ADR 0127): o assistente e os agentes propõem, o módulo dono escreve o que a
 * proposta faz, e só o clique da pessoa na tela confirma. Nada aqui executa.
 */
import { createHash } from "node:crypto";
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { type Id, identificador } from "@app/base/identificadores";
import { diaCivil, type Instante, instante, paredeDe } from "@app/base/tempo";
import { DIAS_SEM_CONTATO } from "@app/servidor/identidade";
import { desativadoPelaPessoa } from "@app/servidor/interruptores";
import {
  type AcaoProponivel,
  type Contexto,
  type ModuloNoServidor,
  travarContadorDeMudancas,
} from "@app/servidor/modulo";
import type { AoMudarDeSituacao, Operacoes } from "@app/servidor/operacoes";
import { sql } from "kysely";
import { z } from "zod";
import {
  type EstadoDaProposta,
  type OrigemDaProposta,
  type PedidoDeProposta,
  pedidoDeProposta,
} from "../contrato.ts";

export interface OpcoesDasPropostas {
  modulos?: readonly ModuloNoServidor[];
  /** O interruptor de operação. */
  desligado?: (modulo: string) => Promise<unknown>;
  ids?: GeradorDeIds;
  /** Para desistir da operação externa preparada, saber em que pé está e gravar o desfecho. */
  operacoes?: Pick<Operacoes, "situacao" | "desistir" | "observar">;
  /** Uma proposta que entra ou sai muda o que a central de avisos mostra. */
  aoMudar?: (contexto: Contexto, proposta: Id) => Promise<void>;
}

export type AcaoRegistrada = { modulo: ModuloNoServidor; acao: AcaoProponivel };

/** Quantas propostas um agente pode deixar esperando ao mesmo tempo. */
export const PENDENTES_POR_AGENTE = 20;

/**
 * A geração do aparelho do agente, enquanto ele vale: não foi encerrado, por revogação, senha
 * nova ou renovação reutilizada, e falou com o serviço dentro do prazo. Cada corte sobe a
 * geração, e a nova ligação do mesmo agente reabre o mesmo aparelho na geração de depois.
 */
async function geracaoViva({ banco, agora }: Contexto, cliente: string, aparelho: string) {
  const { rows } = await sql<{ geracao: number }>`
    SELECT current_device_generation(client_id, id) AS geracao FROM current_devices()
     WHERE client_id = ${cliente} AND id = ${aparelho} AND ended_at IS NULL
       AND last_contact_at > ${agora}::timestamptz - make_interval(days => ${DIAS_SEM_CONTATO})
  `.execute(banco);
  return rows[0]?.geracao ?? null;
}

/** O aparelho é o mesmo, e do mesmo acesso, de quando o agente propôs. */
const aindaVale = async (contexto: Contexto, linha: LinhaDaProposta) =>
  linha.origin !== "agente" ||
  (linha.agent_generation !== null &&
    (await geracaoViva(contexto, linha.agent_client as string, linha.agent_device as string)) ===
      linha.agent_generation);

/**
 * O que a operação externa diz da proposta. A cancelada não entra: a que espera segue como está, e
 * só a que já tinha sido confirmada muda, em `registrarDesfecho`.
 */
const DA_OPERACAO: Partial<Record<string, EstadoDaProposta>> = {
  proposed: "pendente",
  confirmed: "enviando",
  executing: "enviando",
  uncertain: "enviando",
  done: "confirmada",
  refused: "nao_feita",
  manual_review: "a_conferir",
};

/** Os estados de onde a proposta ainda pode andar. */
const EM_ABERTO: ReadonlySet<EstadoDaProposta> = new Set(["pendente", "enviando", "a_conferir"]);

/** A montagem fecha o conjunto e recusa o Cofre, mesmo que alguém o registre por engano. */
export function registrarAcoes(modulos: readonly ModuloNoServidor[]) {
  const acoes = new Map<string, AcaoRegistrada>();
  for (const modulo of modulos) {
    for (const acao of modulo.acoes ?? []) {
      if (modulo.id === "cofre" || acao.nome.startsWith("cofre."))
        throw new Error("O Cofre não se registra no assistente.");
      if (acoes.has(acao.nome)) throw new Error(`Ação repetida: ${acao.nome}.`);
      if ((acao.risco === "reversivel") !== Boolean(acao.desfazer))
        throw new Error(`Só a ação reversível se desfaz: ${acao.nome}.`);
      acoes.set(acao.nome, { modulo, acao });
    }
  }
  return acoes;
}

export interface LinhaDaProposta {
  id: Id;
  version: number;
  origin: "assistente" | "agente";
  agent_client: string | null;
  agent_device: string | null;
  agent_generation: number | null;
  conversation_id: Id | null;
  action: string;
  risk: AcaoProponivel["risco"];
  input: Record<string, unknown>;
  dedupe_key: string;
  title: string;
  destination: string;
  operation_id: Id | null;
  state: EstadoDaProposta;
  created_at: Date;
  decided_at: Date | null;
  changed_at: Date;
  changed_channel: string;
}

export async function lerProposta({ banco, titular }: Contexto, id: Id) {
  const { rows } = await sql<LinhaDaProposta>`
    SELECT * FROM assistant_proposals WHERE owner_id = ${titular} AND id = ${id}`.execute(banco);
  return rows[0] ?? null;
}

// A união fica escrita: a conferência do Mac lê daqui os códigos de recibo.
type CodigoDaRecusa =
  "acao_indisponivel" | "invalido" | "muitas_pendentes" | "proposta_repetida" | "sem_permissao";

export function recusa(code: CodigoDaRecusa, message: string) {
  return { recusa: { code, message } };
}

const INDISPONIVEL = recusa("acao_indisponivel", "Essa ação não está disponível agora.");

/** O que a pessoa viu: a proposta, a entrada e o resumo de agora. */
export function selar(linha: Pick<LinhaDaProposta, "id" | "action" | "input">, resumo: unknown) {
  const ordenado = (valor: unknown): unknown =>
    Array.isArray(valor)
      ? valor.map(ordenado)
      : valor && typeof valor === "object"
        ? Object.fromEntries(
            Object.entries(valor)
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([nome, dentro]) => [nome, ordenado(dentro)]),
          )
        : valor;
  return createHash("sha256")
    .update(JSON.stringify(ordenado([linha.id, linha.action, linha.input, resumo])))
    .digest("base64url");
}

const GUARDA_DAS_PROPOSTAS_MS = 90 * 24 * 60 * 60_000;

export function criarPropostas(opcoes: OpcoesDasPropostas = {}) {
  const acoes = registrarAcoes(opcoes.modulos ?? []);

  /** A ação de um módulo ligado, liberado para a pessoa e que ela não desativou. */
  async function disponivel(contexto: Contexto, nome: string) {
    const registrada = acoes.get(nome);
    if (!registrada) return null;
    const { modulo } = registrada;
    if (modulo.liberado?.(contexto.titular) === false) return null;
    if (await desativadoPelaPessoa(contexto, modulo.id)) return null;
    if (await opcoes.desligado?.(modulo.id)) return null;
    return registrada;
  }

  /**
   * O pedido guardado já não serve à ação, como o apagado junto com a conversa: não há o que
   * conferir nem o que confirmar.
   */
  function semPedido(linha: Pick<LinhaDaProposta, "action" | "input">) {
    const acao = acoes.get(linha.action)?.acao;
    return acao ? !acao.entrada.safeParse(linha.input).success : false;
  }

  /**
   * O estado que vale: a externa é confirmada na janela da operação, e é a operação que diz se a
   * pessoa já clicou e no que deu. O que um aparelho encerrado deixou esperando conta como
   * cancelado.
   */
  async function estadoDe(contexto: Contexto, linha: LinhaDaProposta) {
    const guardado = {
      estado: linha.state,
      decididaEm: linha.decided_at ? instante(linha.decided_at.toISOString()) : null,
    };
    if (!EM_ABERTO.has(linha.state)) return guardado;
    const operacao = linha.operation_id
      ? await opcoes.operacoes?.situacao(contexto, linha.operation_id)
      : undefined;
    const daOperacao = operacao ? DA_OPERACAO[operacao.estado] : undefined;
    if (daOperacao && daOperacao !== "pendente")
      return { estado: daOperacao, decididaEm: operacao?.mudadaEm as Instante | null };
    if (!daOperacao && linha.state !== "pendente") return guardado;
    return !semPedido(linha) && (await aindaVale(contexto, linha))
      ? { estado: "pendente" as const, decididaEm: null }
      : { estado: "cancelada" as const, decididaEm: null };
  }

  async function avisar(contexto: Contexto, id: Id) {
    await opcoes.aoMudar?.(contexto, id);
  }

  async function encerrar(
    contexto: Contexto,
    linha: LinhaDaProposta,
    estado: EstadoDaProposta,
    em: Instante = contexto.agora,
    canal: "assistente" | "trabalho" = "assistente",
  ) {
    await sql`UPDATE assistant_proposals SET state = ${estado}, decided_at = ${em},
      version = version + 1, changed_at = ${contexto.agora}, changed_channel = ${canal}
      WHERE owner_id = ${contexto.titular} AND id = ${linha.id}`.execute(contexto.banco);
    await avisar(contexto, linha.id);
  }

  /** Cada passo da operação externa fica gravado na proposta que a preparou. */
  const registrarDesfecho: AoMudarDeSituacao = async (contexto, mudanca) => {
    const { id, situacao, contaDesligada } = mudanca;
    // Cancelada depois de confirmada, como a que a limpeza larga: não foi feita. A que ainda
    // esperava a pessoa não muda, e pode ser preparada de novo, salvo com a conta desligada.
    const largada = situacao === "canceled";
    let estado = largada ? ("nao_feita" as const) : DA_OPERACAO[situacao];
    if (!estado) return;
    const de =
      largada && !contaDesligada
        ? ["enviando", "a_conferir"]
        : ["pendente", "enviando", "a_conferir"];
    if (estado === "pendente") {
      const { rows } = await sql<LinhaDaProposta>`
        SELECT * FROM assistant_proposals WHERE owner_id = ${contexto.titular}
          AND operation_id = ${id} AND state = ANY(${de}::text[])`.execute(contexto.banco);
      // Voltou a esperar a pessoa, mas o pedido já saiu: nada disto se confirma mais.
      if (rows.some(semPedido)) {
        await opcoes.operacoes?.desistir(contexto, id);
        estado = "cancelada";
      }
    }
    const { rows } = await sql<{ id: Id }>`
      UPDATE assistant_proposals SET state = ${estado},
        decided_at = ${estado === "pendente" ? null : contexto.agora}, version = version + 1,
        changed_at = ${contexto.agora}, changed_channel = 'trabalho'
      WHERE owner_id = ${contexto.titular} AND operation_id = ${id}
        AND state = ANY(${de}::text[]) AND state <> ${estado}
      RETURNING id`.execute(contexto.banco);
    for (const linha of rows) await avisar(contexto, linha.id);
  };
  opcoes.operacoes?.observar(registrarDesfecho);

  async function acoesDisponiveis(contexto: Contexto) {
    const lista = [];
    for (const nome of [...acoes.keys()].sort()) {
      const registrada = await disponivel(contexto, nome);
      if (!registrada) continue;
      const { acao } = registrada;
      lista.push({
        nome,
        risco: acao.risco,
        capacidade: acao.capacidadeDeAgente ?? null,
        descricao: acao.descricao,
        esquema: z.toJSONSchema(acao.entrada, { io: "input" }),
      });
    }
    return lista;
  }

  /** O pedido repetido devolve a mesma proposta; o mesmo pedido com outro id avisa que já existe. */
  async function propor(contexto: Contexto, pedido: PedidoDeProposta) {
    const lido = pedidoDeProposta.safeParse(pedido);
    if (!lido.success) return recusa("invalido", "Confira o pedido.");
    const { id: recebido, origem, acao: nome, entrada } = lido.data;
    const registrada = await disponivel(contexto, nome);
    if (!registrada) return INDISPONIVEL;
    const { acao } = registrada;
    if (
      origem.tipo === "agente" &&
      !(acao.capacidadeDeAgente && contexto.temCapacidade?.(acao.capacidadeDeAgente) === true)
    )
      return recusa("sem_permissao", "Este acesso não pode propor essa ação.");
    const campos = acao.entrada.safeParse(entrada);
    if (!campos.success) return recusa("invalido", "Confira os campos da ação.");
    // Duas propostas iguais ao mesmo tempo passam uma de cada vez.
    await travarContadorDeMudancas(contexto);
    // Só com a trava tomada: a revogação que chegou antes já se vê, e a que vier depois espera e
    // cancela o que for gravado aqui.
    const geracao =
      origem.tipo === "agente" ? await geracaoViva(contexto, origem.cliente, origem.acesso) : null;
    if (origem.tipo === "agente" && geracao === null)
      return recusa("sem_permissao", "Este acesso foi encerrado.");
    const id = identificador(recebido);
    const anterior = await lerProposta(contexto, id);
    if (anterior) {
      const mesma =
        anterior.action === nome &&
        anterior.agent_device === (origem.tipo === "agente" ? origem.acesso : null) &&
        selar(anterior, null) === selar({ id, action: nome, input: campos.data }, null);
      return mesma
        ? { id, estado: (await estadoDe(contexto, anterior)).estado }
        : recusa("invalido", "Esse identificador já foi usado.");
    }
    const conferida = await acao.conferir(contexto, campos.data);
    if (conferida.recusa) return { recusa: conferida.recusa };
    const { rows: iguais } = await sql<LinhaDaProposta>`
      SELECT * FROM assistant_proposals WHERE owner_id = ${contexto.titular}
        AND dedupe_key = ${conferida.chave} AND state IN ('pendente', 'enviando')`.execute(
      contexto.banco,
    );
    for (const linha of iguais) {
      const atual = await estadoDe(contexto, linha);
      if (atual.estado === "pendente" || atual.estado === "enviando")
        return recusa("proposta_repetida", "Já há uma proposta igual esperando a confirmação.");
      await encerrar(contexto, linha, atual.estado, atual.decididaEm ?? contexto.agora);
    }
    if (origem.tipo === "agente") {
      const { rows } = await sql<{ total: string }>`
        SELECT count(*) AS total FROM assistant_proposals
        WHERE owner_id = ${contexto.titular} AND agent_device = ${origem.acesso}
          AND state = 'pendente' AND operation_id IS NULL`.execute(contexto.banco);
      if (Number(rows[0]?.total) >= PENDENTES_POR_AGENTE)
        return recusa(
          "muitas_pendentes",
          "Há propostas demais esperando confirmação. Peça para a pessoa decidir antes de propor.",
        );
    }
    await sql`INSERT INTO assistant_proposals (owner_id, id, origin, agent_client, agent_device,
        agent_generation, conversation_id, action, risk, input, dedupe_key, title, destination, state, created_at,
        changed_at, changed_channel)
      VALUES (${contexto.titular}, ${id}, ${origem.tipo},
        ${origem.tipo === "agente" ? origem.cliente : null},
        ${origem.tipo === "agente" ? origem.acesso : null}, ${geracao},
        ${origem.tipo === "assistente" ? (origem.conversa ?? null) : null},
        ${nome}, ${acao.risco}, ${JSON.stringify(campos.data)}::jsonb, ${conferida.chave},
        ${conferida.resumo.titulo}, ${conferida.resumo.destino}, 'pendente', ${contexto.agora},
        ${contexto.agora}, ${origem.tipo})`.execute(contexto.banco);
    await avisar(contexto, id);
    return { id, estado: "pendente" as const };
  }

  /**
   * O que a resposta do assistente sugeriu. Ação desconhecida ou registro que não foi consultado é
   * descartado sem aviso: texto lido não faz o assistente falar de outro registro.
   */
  async function registrarPropostas(
    contexto: Contexto,
    pedido: {
      conversa: Id;
      propostas: readonly { acao: string; entrada: Record<string, unknown> }[];
      consultados: readonly Id[];
    },
  ) {
    const consultados = new Set<string>(pedido.consultados);
    const gravadas: Id[] = [];
    let descartadas = 0;
    for (const { acao: nome, entrada } of pedido.propostas.slice(0, 5)) {
      const acao = acoes.get(nome)?.acao;
      const campos = acao?.entrada.safeParse(entrada);
      const citados = campos?.success ? (acao?.registros?.(campos.data) ?? []) : null;
      if (!opcoes.ids || !citados?.every((registro) => consultados.has(registro))) {
        descartadas += 1;
        continue;
      }
      const feita = await propor(contexto, {
        id: opcoes.ids.novo(),
        origem: { tipo: "assistente", conversa: pedido.conversa },
        acao: nome,
        entrada,
      });
      if ("id" in feita) gravadas.push(feita.id);
      else descartadas += 1;
    }
    return { gravadas, descartadas: descartadas + Math.max(0, pedido.propostas.length - 5) };
  }

  /** A revogação do agente: o que ele deixou esperando sai, e nada é executado. */
  async function cancelarPropostasDoCliente(contexto: Contexto, acesso: string) {
    await travarContadorDeMudancas(contexto);
    const { rows } = await sql<LinhaDaProposta>`
      SELECT * FROM assistant_proposals WHERE owner_id = ${contexto.titular}
        AND agent_device = ${acesso} AND state = 'pendente'`.execute(contexto.banco);
    let canceladas = 0;
    for (const linha of rows) {
      const atual = await estadoDe(contexto, linha);
      if (atual.estado !== "pendente" && atual.estado !== "cancelada") {
        // A pessoa já confirmou na janela: a decisão é dela, e fica no histórico.
        await encerrar(contexto, linha, atual.estado, atual.decididaEm ?? contexto.agora);
        continue;
      }
      if (linha.operation_id) await opcoes.operacoes?.desistir(contexto, linha.operation_id);
      await encerrar(contexto, linha, "cancelada");
      canceladas += 1;
    }
    return canceladas;
  }

  /**
   * Junto com a conversa apagada sai o texto que veio dela: o que esperava é apagado, e o que já
   * foi decidido fica no histórico só com o título, o destino e a data.
   */
  async function apagarPropostasDaConversa(contexto: Contexto, conversa: Id) {
    const { banco, titular } = contexto;
    await travarContadorDeMudancas(contexto);
    const { rows } = await sql<LinhaDaProposta>`
      SELECT * FROM assistant_proposals
      WHERE owner_id = ${titular} AND conversation_id = ${conversa}`.execute(banco);
    for (const linha of rows) {
      const atual = await estadoDe(contexto, linha);
      if (atual.estado === "pendente") {
        if (linha.operation_id) await opcoes.operacoes?.desistir(contexto, linha.operation_id);
        await sql`DELETE FROM assistant_proposals
          WHERE owner_id = ${titular} AND id = ${linha.id}`.execute(banco);
        await avisar(contexto, linha.id);
        continue;
      }
      if (linha.state === "pendente")
        await encerrar(contexto, linha, atual.estado, atual.decididaEm ?? contexto.agora);
      await sql`UPDATE assistant_proposals SET conversation_id = NULL, input = '{}'::jsonb,
        dedupe_key = action WHERE owner_id = ${titular} AND id = ${linha.id}`.execute(banco);
    }
  }

  /** A limpeza diária: encerra o que o acesso vencido deixou esperando e apaga o que venceu. */
  async function limpar(contexto: Contexto) {
    const { banco, titular, agora } = contexto;
    // O acesso que venceu por silêncio não sobe a geração: o cancelamento fica gravado aqui, antes
    // de uma nova ligação reabrir o aparelho. A preparada entra: ninguém a confirmou.
    const deAgentes = async () =>
      (
        await sql<LinhaDaProposta>`
          SELECT * FROM assistant_proposals WHERE owner_id = ${titular}
            AND origin = 'agente' AND state = 'pendente'`.execute(banco)
      ).rows;
    let rows = await deAgentes();
    // Só com o que olhar: a trava espera a confirmação que estiver em curso, e a releitura a vê.
    if (rows.length) {
      await travarContadorDeMudancas(contexto);
      rows = await deAgentes();
    }
    for (const linha of rows) {
      const atual = await estadoDe(contexto, linha);
      if (atual.estado === "pendente") continue;
      // A confirmada na janela não se cancela: fica gravado o que a operação diz.
      if (atual.estado === "cancelada" && linha.operation_id)
        await opcoes.operacoes?.desistir(contexto, linha.operation_id);
      await encerrar(contexto, linha, atual.estado, atual.decididaEm ?? agora, "trabalho");
    }
    const corte = new Date(Date.parse(agora) - GUARDA_DAS_PROPOSTAS_MS).toISOString();
    await sql`DELETE FROM assistant_proposals WHERE owner_id = ${titular}
      AND created_at < ${corte}`.execute(banco);
  }

  /**
   * A conta saiu: a externa que esperava e já não tem de onde sair termina aqui, gravada, para não
   * voltar a valer se a conta for ligada de novo. Chamada depois de apagada a cópia da origem.
   */
  async function encerrarSemOrigem(contexto: Contexto) {
    const { rows } = await sql<LinhaDaProposta>`
      SELECT * FROM assistant_proposals WHERE owner_id = ${contexto.titular}
        AND state = 'pendente' AND risk = 'externa'`.execute(contexto.banco);
    for (const linha of rows) {
      if (semPedido(linha)) continue;
      const conferida = await acoes.get(linha.action)?.acao.conferir(contexto, linha.input);
      if (conferida?.recusa?.code === "nao_encontrado")
        await encerrar(contexto, linha, "cancelada", contexto.agora, "trabalho");
    }
  }

  return {
    limpar,
    encerrarSemOrigem,
    registrarDesfecho,
    apagarPropostasDaConversa,
    disponivel,
    estadoDe,
    acoesDisponiveis,
    propor,
    registrarPropostas,
    cancelarPropostasDoCliente,
  };
}

export type Propostas = ReturnType<typeof criarPropostas>;

/** Quem propôs, do jeito que se mostra e se guarda. */
export function origemDaLinha(linha: LinhaDaProposta): OrigemDaProposta {
  return linha.origin === "agente"
    ? {
        tipo: "agente",
        acesso: linha.agent_device as string,
        cliente: linha.agent_client as "agente-claude-code" | "agente-codex",
      }
    : { tipo: "assistente", ...(linha.conversation_id && { conversa: linha.conversation_id }) };
}

/**
 * A proposta que espera aparece na central. A hora é a do minuto seguinte: aviso com hora anterior
 * à própria mudança não nasce. Preparada na janela da origem, a pessoa já viu.
 */
export const propostasParaAvisos = {
  async ler(contexto: Contexto, id: Id) {
    const linha = await lerProposta(contexto, id);
    if (!linha) return null;
    const quando = instante(new Date(linha.created_at.getTime() + 60_000).toISOString());
    const parede = paredeDe(quando, contexto.fuso);
    return {
      prazo: diaCivil(parede.slice(0, 10)),
      hora: parede.slice(11, 16),
      ativo:
        linha.state === "pendente" && !linha.operation_id && (await aindaVale(contexto, linha)),
      mudadoEm: instante(linha.changed_at.toISOString()),
      propostaEm: instante(linha.created_at.toISOString()),
    };
  },
  async titulos({ banco, titular }: Contexto, ids: readonly Id[]) {
    if (!ids.length) return new Map<Id, string>();
    const { rows } = await sql<{ id: Id; title: string }>`
      SELECT id, title FROM assistant_proposals
      WHERE owner_id = ${titular} AND id = ANY(${[...ids]}::uuid[])`.execute(banco);
    return new Map(rows.map(({ id, title }) => [id, `Confirmar: ${title}`]));
  },
};
