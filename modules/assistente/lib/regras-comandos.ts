/** Os comandos e as consultas das regras pessoais. Só a pessoa, pela tela, chega aqui. */
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type {
  Canal,
  ComandoComImpedimento,
  Consulta,
  Contexto,
  Entidade,
  ModeloDeRegra,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  criacaoDeRegra,
  desfazimentoDeRegra,
  mudancaDeRegra,
  type PreviaDaRegra,
  pedidoDePreviaDaRegra,
  type RegrasPessoaisNaTela,
  semEntrada,
} from "../contrato.ts";
import {
  LIMITE_POR_DIA,
  type LinhaDaRegra,
  type LinhaDoItem,
  lerRegra,
  type Regras,
  TIPO_DA_REGRA,
} from "./regras.ts";

const SEMANA_MS = 7 * 24 * 60 * 60 * 1000;
const EXECUCOES_NA_LISTA = 30;

const RESERVADO = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "assistente.escrever",
  recusaDita: true,
} as const;

const indisponivel = { code: "regra_indisponivel", message: "Esta regra não está disponível." };
const semPermissao = {
  code: "fonte_sem_permissao",
  message: "Autorize a inteligência artificial a ler o Drive, nos Ajustes, antes de ligar a regra.",
};

/** Só a pessoa liga, desliga e desfaz. */
function exigirPessoa(canal: Canal) {
  if (canal !== "web" && canal !== "mac") throw new Error("Canal que não muda regra.");
}

/** O mesmo escopo com outra maiúscula ou outro espaço é o mesmo escopo. */
const chaveDoEscopo = (escopo: Record<string, unknown>) =>
  JSON.stringify(
    Object.keys(escopo)
      .sort()
      .map((campo) => {
        const valor = escopo[campo];
        return [
          campo,
          typeof valor === "string"
            ? valor.normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase("pt-BR")
            : valor,
        ];
      }),
  );

function lerEscopo(modelo: ModeloDeRegra, texto: unknown) {
  let lido: unknown;
  try {
    lido = JSON.parse(String(texto));
  } catch {
    return null;
  }
  const escopo = modelo.escopo.safeParse(lido);
  return escopo.success ? escopo.data : null;
}

interface LinhaDaExecucao {
  id: Id;
  version: number;
  rule_id: Id;
  reason: string | null;
  created_at: Date;
  undone_at: Date | null;
  changed_at: Date;
  changed_channel: Canal;
}

async function lerExecucao({ banco, titular }: Contexto, id: Id) {
  const { rows } = await sql<LinhaDaExecucao>`
    SELECT * FROM personal_rule_runs WHERE owner_id = ${titular} AND id = ${id}`.execute(banco);
  return rows[0] ?? null;
}

async function lerItem({ banco, titular }: Contexto, id: Id) {
  const { rows } = await sql<LinhaDoItem>`
    SELECT * FROM personal_rule_items WHERE owner_id = ${titular} AND id = ${id}`.execute(banco);
  return rows[0] ?? null;
}

const registro = (
  linha: { version: number; changed_at: Date; changed_channel: Canal },
  campos: Record<string, unknown>,
) => ({
  versao: linha.version,
  campos,
  canal: linha.changed_channel,
  alteradoEm: instante(linha.changed_at.toISOString()),
});

export function operacoesDasRegras(regras: Regras) {
  const regra: Entidade = {
    tipo: TIPO_DA_REGRA,
    async ler(contexto, id) {
      const linha = await lerRegra(contexto, id);
      return linha && registro(linha, { status: linha.status });
    },
    async inserir(contexto, id, { campos, agora, versao, canal }) {
      exigirPessoa(canal);
      const pedido = criacaoDeRegra.parse(campos);
      const modelo = regras.modelos.get(pedido.model);
      const escopo = modelo && lerEscopo(modelo, pedido.scope);
      if (!escopo) throw new Error("Regra inválida.");
      await sql`INSERT INTO personal_rules (owner_id, id, version, model, scope, status,
          armed_at, created_at, changed_at, changed_channel)
        VALUES (${contexto.titular}, ${id}, ${versao}, ${pedido.model},
          ${JSON.stringify(escopo)}::jsonb, 'ativa', ${agora}, ${agora}, ${agora},
          ${canal})`.execute(contexto.banco);
    },
    async atualizar(contexto, id, { campos, agora, versao, canal }) {
      exigirPessoa(canal);
      const { status } = mudancaDeRegra.parse(campos);
      // Religar começa a contar de novo as execuções desfeitas.
      await sql`UPDATE personal_rules SET status = ${status}, notice = NULL, notice_at = NULL,
          armed_at = CASE WHEN ${status} = 'ativa' THEN ${agora}::timestamptz ELSE armed_at END,
          version = ${versao}, changed_at = ${agora}, changed_channel = ${canal}
        WHERE owner_id = ${contexto.titular} AND id = ${id}`.execute(contexto.banco);
    },
    async remover() {
      throw new Error("A regra é desligada, não excluída.");
    },
  };

  const execucao: Entidade = {
    tipo: "execucaoDaRegra",
    async ler(contexto, id) {
      const linha = await lerExecucao(contexto, id);
      return linha && registro(linha, { status: linha.undone_at ? "desfeita" : "feita" });
    },
    async inserir() {
      throw new Error("A execução não é criada por comando.");
    },
    async atualizar(contexto, id, { agora, versao, canal }) {
      exigirPessoa(canal);
      const linha = (await lerExecucao(contexto, id)) as LinhaDaExecucao;
      const dona = (await lerRegra(contexto, linha.rule_id)) as LinhaDaRegra;
      const { rows } = await sql<LinhaDoItem>`
        SELECT * FROM personal_rule_items WHERE owner_id = ${contexto.titular}
          AND run_id = ${id} AND status = 'criada' ORDER BY id`.execute(contexto.banco);
      for (const item of rows) await regras.desfazerItem(contexto, dona, item, canal);
      await sql`UPDATE personal_rule_runs SET undone_at = ${agora}, version = ${versao},
          changed_at = ${agora}, changed_channel = ${canal}
        WHERE owner_id = ${contexto.titular} AND id = ${id}`.execute(contexto.banco);
      await regras.conferirPausa(contexto, linha.rule_id);
    },
    async remover() {
      throw new Error("A execução não é excluída por comando.");
    },
  };

  const item: Entidade = {
    tipo: "itemDaRegra",
    async ler(contexto, id) {
      const linha = await lerItem(contexto, id);
      return linha && registro(linha, { status: linha.status });
    },
    async inserir() {
      throw new Error("O item não é criado por comando.");
    },
    async atualizar(contexto, id, { agora, canal }) {
      exigirPessoa(canal);
      const linha = (await lerItem(contexto, id)) as LinhaDoItem;
      const dona = (await lerRegra(contexto, linha.rule_id)) as LinhaDaRegra;
      await regras.desfazerItem(contexto, dona, linha, canal);
      // Desfeito o último, a execução conta como desfeita.
      const { rows } = await sql`UPDATE personal_rule_runs SET undone_at = ${agora},
          version = version + 1, changed_at = ${agora}, changed_channel = ${canal}
        WHERE owner_id = ${contexto.titular} AND id = ${linha.run_id} AND undone_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM personal_rule_items i
            WHERE i.owner_id = ${contexto.titular} AND i.run_id = ${linha.run_id}
              AND i.status IN ('criada', 'mantida'))
        RETURNING id`.execute(contexto.banco);
      if (rows.length) await regras.conferirPausa(contexto, linha.rule_id);
    },
    async remover() {
      throw new Error("O item não é excluído por comando.");
    },
  };

  /** Por que a regra não pode ser ligada com este escopo, agora. */
  async function naoLiga(contexto: Contexto, nome: string, escopo: unknown) {
    const modelo = await regras.disponivel(contexto, nome);
    if (!modelo) return indisponivel;
    const lido = lerEscopo(modelo, escopo);
    if (!lido) return { code: "invalido", message: "Confira o que a regra deve acompanhar." };
    const recusa = await modelo.conferir(contexto, lido);
    if (recusa) return recusa;
    return (await regras.autorizada(contexto, modelo)) ? null : semPermissao;
  }

  /** Outra regra ligada, ou parada, que acompanha a mesma coisa. */
  async function haIgual(contexto: Contexto, nome: string, escopo: unknown, menos?: Id) {
    const modelo = regras.modelos.get(nome) as ModeloDeRegra;
    const novo = lerEscopo(modelo, escopo);
    if (!novo) return null;
    const { rows } = await sql<{ id: string; scope: Record<string, unknown> }>`
      SELECT id, scope FROM personal_rules WHERE owner_id = ${contexto.titular}
        AND model = ${modelo.nome} AND status <> 'desligada'`.execute(contexto.banco);
    const igual = rows.some((outra) => {
      const lido = modelo.escopo.safeParse(outra.scope);
      return outra.id !== menos && lido.success && chaveDoEscopo(lido.data) === chaveDoEscopo(novo);
    });
    return igual ? { code: "regra_existente", message: "Já existe uma regra igual a esta." } : null;
  }

  const criarRegraPessoal: ComandoComImpedimento = {
    ...RESERVADO,
    operacao: "criar",
    entidade: regra,
    campos: criacaoDeRegra,
    async impedimento(contexto, _id, campos) {
      const recusa = await naoLiga(contexto, String(campos.model), campos.scope);
      return recusa ?? haIgual(contexto, String(campos.model), campos.scope);
    },
  };

  const mudarRegraPessoal: ComandoComImpedimento = {
    ...RESERVADO,
    operacao: "editar",
    entidade: regra,
    campos: mudancaDeRegra,
    jaCumprido: (atual, campos) => atual.campos.status === campos.status,
    async impedimento(contexto, id, campos) {
      if (campos.status !== "ativa") return null;
      const linha = await lerRegra(contexto, id);
      if (!linha) return indisponivel;
      const escopo = JSON.stringify(linha.scope);
      const recusa = await naoLiga(contexto, linha.model, escopo);
      return recusa ?? haIgual(contexto, linha.model, escopo, id);
    },
  };

  /** Desfazer mexe no módulo dono: desativado, nada muda. */
  async function naoDesfaz(contexto: Contexto, regraId: Id) {
    const linha = await lerRegra(contexto, regraId);
    return linha && (await regras.disponivel(contexto, linha.model)) ? null : indisponivel;
  }

  const desfazerExecucaoDaRegra: ComandoComImpedimento = {
    ...RESERVADO,
    operacao: "editar",
    entidade: execucao,
    campos: desfazimentoDeRegra,
    jaCumprido: (atual) => atual.campos.status === "desfeita",
    async impedimento(contexto, id) {
      const linha = await lerExecucao(contexto, id);
      return linha ? naoDesfaz(contexto, linha.rule_id) : indisponivel;
    },
  };

  const desfazerItemDaRegra: ComandoComImpedimento = {
    ...RESERVADO,
    operacao: "editar",
    entidade: item,
    campos: desfazimentoDeRegra,
    jaCumprido: (atual) => atual.campos.status === "desfeita",
    async impedimento(contexto, id) {
      const linha = await lerItem(contexto, id);
      if (!linha) return indisponivel;
      if (linha.status !== "criada")
        return { code: "regra_sem_desfazer", message: "Este item não tem o que desfazer." };
      return naoDesfaz(contexto, linha.rule_id);
    },
  };

  async function execucoesDa(contexto: Contexto, regraId: Id, dona: string) {
    const { rows: execucoes } = await sql<LinhaDaExecucao>`
      SELECT * FROM personal_rule_runs WHERE owner_id = ${contexto.titular}
        AND rule_id = ${regraId}
      ORDER BY created_at DESC, id LIMIT ${EXECUCOES_NA_LISTA}`.execute(contexto.banco);
    const lista: RegrasPessoaisNaTela["rules"][number]["runs"] = [];
    for (const linha of execucoes) {
      const { rows: itens } = await sql<LinhaDoItem>`
        SELECT * FROM personal_rule_items WHERE owner_id = ${contexto.titular}
          AND run_id = ${linha.id} ORDER BY created_at, id`.execute(contexto.banco);
      const nomeDe = await regras.nomear(
        contexto,
        itens.map(({ key }) => ({ model: dona, key })),
      );
      const nomeados = itens.map((item) => ({ ...item, titulo: nomeDe(item.key) }));
      // Criados no mesmo instante, saem em ordem de nome.
      nomeados.sort(
        (a, b) =>
          a.created_at.getTime() - b.created_at.getTime() ||
          a.titulo.localeCompare(b.titulo, "pt-BR"),
      );
      lista.push({
        id: linha.id,
        version: linha.version,
        at: linha.created_at.toISOString(),
        reason: linha.reason,
        undone: linha.undone_at !== null,
        items: nomeados.map(({ id, version, titulo, record_id, status }) => ({
          id,
          version,
          title: titulo,
          record_id,
          status,
        })),
      });
    }
    return lista;
  }

  const regrasPessoais: Consulta<Record<string, never>, RegrasPessoaisNaTela> = {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "assistente.ler",
    entrada: semEntrada,
    async carregar(contexto) {
      const models: RegrasPessoaisNaTela["models"] = [];
      for (const nome of regras.modelos.keys()) {
        const modelo = await regras.disponivel(contexto, nome);
        if (!modelo) continue;
        const formulario = await modelo.formulario(contexto);
        models.push({
          name: modelo.nome,
          title: modelo.titulo,
          description: modelo.descricao,
          source_authorized: await regras.autorizada(contexto, modelo),
          calendars: formulario.calendarios.map(({ id, nome: name }) => ({ id, name })),
          examples: formulario.exemplos.map(({ titulo, escopo }) => ({
            title: titulo,
            scope: JSON.stringify(escopo),
          })),
        });
      }
      const { rows } = await sql<LinhaDaRegra>`
        SELECT * FROM personal_rules WHERE owner_id = ${contexto.titular}
        ORDER BY created_at DESC, id LIMIT 50`.execute(contexto.banco);
      const rules: RegrasPessoaisNaTela["rules"] = [];
      for (const linha of rows) {
        const modelo = regras.modelos.get(linha.model);
        const escopo = modelo?.escopo.safeParse(linha.scope);
        rules.push({
          id: linha.id,
          version: linha.version,
          model: linha.model,
          title: modelo?.titulo ?? "Regra de um modelo que saiu",
          summary: modelo && escopo?.success ? await modelo.resumir(contexto, escopo.data) : "",
          status: linha.status,
          notice: linha.notice,
          notice_at: linha.notice_at?.toISOString() ?? null,
          runs: await execucoesDa(contexto, linha.id, linha.model),
        });
      }
      return { daily_limit: LIMITE_POR_DIA, models, rules };
    },
    montar: (dados) => dados,
  };

  /** O que a regra teria feito com as reuniões da última semana. Não grava nada. */
  const previaDaRegra: Consulta<{ model: string; scope: string }, PreviaDaRegra | null> = {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "assistente.ler",
    entradaNoCorpo: true,
    entrada: pedidoDePreviaDaRegra,
    async carregar(contexto, pedido) {
      const modelo = await regras.disponivel(contexto, pedido.model);
      const escopo = modelo && lerEscopo(modelo, pedido.scope);
      if (!modelo || !escopo || (await modelo.conferir(contexto, escopo))) return null;
      const desde = new Date(Date.parse(contexto.agora) - SEMANA_MS).toISOString();
      const achados = await modelo.candidatos(contexto, escopo, { desde });
      return {
        items: achados.map(({ titulo, quando, feito }) => ({
          title: titulo,
          at: quando,
          done: feito,
        })),
        without_search: await modelo.semAnalise(contexto, escopo, desde),
        daily_limit: LIMITE_POR_DIA,
      };
    },
    montar: (dados) => dados,
  };

  return {
    comandos: {
      criarRegraPessoal,
      mudarRegraPessoal,
      desfazerExecucaoDaRegra,
      desfazerItemDaRegra,
    },
    consultas: { regrasPessoais, previaDaRegra },
  };
}
