/**
 * Confirmar, recusar, preparar e desfazer, item por item. Só o aplicativo, pela web ou pelo Mac:
 * o assistente e os agentes ouvem que não podem, antes de o pedido ser lido.
 */
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type {
  Canal,
  ComandoComImpedimento,
  Consulta,
  Contexto,
  Entidade,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  confirmacaoDaProposta,
  desfazimentoDaProposta,
  filtroDePropostas,
  preparoDaProposta,
  recusaDaProposta,
} from "../contrato.ts";
import {
  type LinhaDaProposta,
  lerProposta,
  type OpcoesDasPropostas,
  origemDaLinha,
  type Propostas,
  selar,
} from "./propostas.ts";

/** Os Avisos usam o mesmo nome como tipo de item, e o banco deles só aceita minúsculas. */
const TIPO = "propostadoassistente";
const RESERVADO = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "assistente.escrever",
  recusaDita: true,
} as const;

/** Só a pessoa decide o que sai. */
function exigirPessoa(canal: Canal) {
  if (canal !== "web" && canal !== "mac") throw new Error("Canal que não confirma.");
}

const indisponivel = { code: "acao_indisponivel", message: "Essa ação não está disponível agora." };
const decidida = { code: "ja_decidida", message: "Essa proposta já foi decidida." };

export function operacoesDasPropostas(propostas: Propostas, opcoes: OpcoesDasPropostas) {
  const entidade: Entidade = {
    tipo: TIPO,
    async ler(contexto, id) {
      const linha = await lerProposta(contexto, id);
      if (!linha) return null;
      const { estado } = await propostas.estadoDe(contexto, linha);
      return {
        versao: linha.version,
        campos: { status: estado, seal: null, operation_id: linha.operation_id },
        canal: linha.changed_channel as Canal,
        alteradoEm: instante(linha.changed_at.toISOString()),
      };
    },
    async inserir() {
      // A proposta nasce de `propor`, não de um comando.
      throw new Error("A proposta não é criada por comando.");
    },
    async atualizar(contexto, id, { campos, versao, canal, agora }) {
      exigirPessoa(canal);
      const linha = (await lerProposta(contexto, id)) as LinhaDaProposta;
      // Preparar parte de uma que espera: a operação nova ainda não tem desfecho.
      const estado =
        (campos.status as string | undefined) ?? (campos.operation_id ? "pendente" : linha.state);
      const operacao = (campos.operation_id as string | undefined) ?? linha.operation_id;
      // Preparar de novo larga a operação anterior, que ninguém confirmou.
      if (linha.operation_id && (estado === "recusada" || operacao !== linha.operation_id))
        await opcoes.operacoes?.desistir(contexto, linha.operation_id);
      await sql`UPDATE assistant_proposals SET state = ${estado}, operation_id = ${operacao},
        decided_at = ${estado === "pendente" ? null : agora}, version = ${versao},
        changed_at = ${agora}, changed_channel = ${canal}
        WHERE owner_id = ${contexto.titular} AND id = ${id}`.execute(contexto.banco);
    },
    async remover() {
      throw new Error("A proposta não é excluída por comando.");
    },
  };

  /** A ação e o selo de agora; ou por que não se confirma. */
  async function conferir(contexto: Contexto, id: Id) {
    const linha = (await lerProposta(contexto, id)) as LinhaDaProposta;
    if ((await propostas.estadoDe(contexto, linha)).estado !== "pendente")
      return { impedimento: decidida };
    const registrada = await propostas.disponivel(contexto, linha.action);
    if (!registrada) return { impedimento: indisponivel };
    const conferida = await registrada.acao.conferir(contexto, linha.input, { revelar: true });
    if (conferida.recusa) return { impedimento: conferida.recusa };
    return { selo: selar(linha, conferida.resumo), risco: registrada.acao.risco };
  }

  const confirmarProposta: ComandoComImpedimento = {
    ...RESERVADO,
    operacao: "editar",
    entidade,
    campos: confirmacaoDaProposta,
    jaCumprido: (atual) => atual.campos.status === "confirmada",
    async impedimento(contexto, id, campos) {
      const feita = await conferir(contexto, id);
      if (feita.impedimento) return feita.impedimento;
      if (feita.risco === "externa")
        return { code: "janela_da_origem", message: "Confirme pela janela do serviço de origem." };
      // Conta, valor ou destino mudaram desde que a pessoa viu: a confirmação não vale.
      return feita.selo === campos.seal
        ? null
        : {
            code: "proposta_mudou",
            message: "A proposta mudou desde que você viu. Confira de novo.",
          };
    },
    async junto(contexto, id, _campos, _atual) {
      const linha = (await lerProposta(contexto, id)) as LinhaDaProposta;
      const registrada = await propostas.disponivel(contexto, linha.action);
      return registrada ? registrada.acao.comando(contexto, id, linha.input) : null;
    },
  };

  /** A externa: cria a operação que a janela de sempre mostra e confirma (ADR 0020). */
  const prepararProposta: ComandoComImpedimento = {
    ...RESERVADO,
    operacao: "editar",
    entidade,
    campos: preparoDaProposta,
    async impedimento(contexto, id) {
      const feita = await conferir(contexto, id);
      if (feita.impedimento) return feita.impedimento;
      return feita.risco === "externa" ? null : indisponivel;
    },
    async junto(contexto, id, campos) {
      const linha = (await lerProposta(contexto, id)) as LinhaDaProposta;
      const registrada = await propostas.disponivel(contexto, linha.action);
      return registrada
        ? registrada.acao.comando(contexto, campos.operation_id as Id, linha.input)
        : null;
    },
  };

  const recusarProposta: ComandoComImpedimento = {
    ...RESERVADO,
    operacao: "editar",
    entidade,
    campos: recusaDaProposta,
    jaCumprido: (atual) => atual.campos.status === "recusada",
    async impedimento(contexto, id) {
      const atual = await entidade.ler(contexto, id);
      return atual?.campos.status === "pendente" ? null : decidida;
    },
  };

  const desfazerProposta: ComandoComImpedimento = {
    ...RESERVADO,
    operacao: "editar",
    entidade,
    campos: desfazimentoDaProposta,
    jaCumprido: (atual) => atual.campos.status === "desfeita",
    async impedimento(contexto, id) {
      const linha = (await lerProposta(contexto, id)) as LinhaDaProposta;
      if (linha.state !== "confirmada" || linha.risk !== "reversivel")
        return { code: "sem_desfazer", message: "Essa ação não se desfaz por aqui." };
      return (await propostas.disponivel(contexto, linha.action)) ? null : indisponivel;
    },
    async junto(contexto, id) {
      const linha = (await lerProposta(contexto, id)) as LinhaDaProposta;
      const desfazer = (await propostas.disponivel(contexto, linha.action))?.acao.desfazer?.(id);
      return desfazer
        ? {
            ...desfazer,
            recusa: {
              code: "ja_mudou",
              message: "O que foi criado já mudou ou foi excluído. Nada foi desfeito.",
            },
          }
        : null;
    },
  };

  /** As que esperam e o histórico, cada uma com o resumo de agora, escrito pelo módulo. */
  const propostasDoAssistente: Consulta<
    { conversa?: string | undefined; revelar?: string | undefined },
    object
  > = {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "assistente.ler",
    entrada: filtroDePropostas,
    async carregar(contexto, { conversa, revelar }) {
      const { rows } = await sql<LinhaDaProposta>`
        SELECT * FROM assistant_proposals WHERE owner_id = ${contexto.titular}
          AND (${conversa ?? null}::uuid IS NULL OR conversation_id = ${conversa ?? null}::uuid)
        -- As que esperam aparecem todas, da mais antiga à mais nova; o limite é só do histórico.
        AND (state IN ('pendente', 'enviando', 'a_conferir') OR id IN (
          SELECT id FROM assistant_proposals WHERE owner_id = ${contexto.titular}
            AND state NOT IN ('pendente', 'enviando', 'a_conferir')
          ORDER BY created_at DESC, id LIMIT 100))
        ORDER BY (state <> 'pendente'), CASE WHEN state = 'pendente' THEN created_at END,
          created_at DESC, id`.execute(contexto.banco);
      const lista = [];
      for (const linha of rows) {
        const { estado, decididaEm } = await propostas.estadoDe(contexto, linha);
        const registrada =
          estado === "pendente" ? await propostas.disponivel(contexto, linha.action) : null;
        const conferida = await registrada?.acao.conferir(contexto, linha.input, {
          revelar: revelar === linha.id,
        });
        const resumo = conferida?.resumo;
        // A externa decidida leva o registro: é por ele que se abre a janela da origem.
        const origem =
          registrada ??
          (linha.risk === "externa" ? await propostas.disponivel(contexto, linha.action) : null);
        const guardada = origem?.acao.entrada.safeParse(linha.input);
        // Sem ver o que está oculto, não há o que confirmar.
        const inteiro = resumo?.campos.every((campo) => !campo.oculto);
        lista.push({
          id: linha.id,
          version: linha.version,
          origin: origemDaLinha(linha).tipo,
          agent_client: linha.agent_client,
          conversation_id: linha.conversation_id,
          action: linha.action,
          records: (guardada?.success && origem?.acao.registros?.(linha.input)) || [],
          risk: linha.risk,
          state: estado,
          title: linha.title,
          destination: linha.destination,
          operation_id: linha.operation_id,
          created_at: linha.created_at.toISOString(),
          decided_at: decididaEm,
          summary: resumo ?? null,
          seal: resumo && inteiro ? selar(linha, resumo) : null,
          refusal:
            estado !== "pendente" || resumo ? null : (conferida?.recusa ?? indisponivel).message,
        });
      }
      return { proposals: lista };
    },
    montar: (dados) => dados,
  };

  return {
    comandos: { confirmarProposta, prepararProposta, recusarProposta, desfazerProposta },
    consultas: { propostasDoAssistente },
  };
}
