import { transcricaoParaIa } from "@app/arquivos/servidor";
import {
  consultaDaPerguntaLivre,
  criarAssistente,
  criarRegras,
  EXCLUSAO_DA_CONVERSA,
  ligarFontesDaBusca,
  moduloDoAssistente,
  type OpcoesDasPropostas,
  type OpcoesDasRegras,
  operacoesDasConversas,
  type Regras,
  type RetiradaPreparada,
  trabalhoDeRetiradas,
} from "@app/assistente/servidor";
import { type Id, identificador } from "@app/base/identificadores";
import { fonteClickUpParaPerguntas } from "@app/clickup/servidor";
import type { RegistroDeExclusoes } from "@app/conectores/exclusoes";
import { dividirFalas, lerResumo } from "@app/reunioes/dominio";
import {
  fonteReunioesParaPerguntas,
  gravarSugestoes,
  retomarResumosDaReuniao,
  TRABALHO_DA_PROCURA_POR_REGRA,
  TRABALHO_DAS_SUGESTOES,
} from "@app/reunioes/servidor";
import { desativadoPelaPessoa, exigirModuloLigado } from "@app/servidor/interruptores";
import type { Alvo, Contexto, ModuloNoServidor, Trabalho } from "@app/servidor/modulo";
import { agendar, travarContadorDeMudancas } from "@app/servidor/modulo";
import { sql } from "kysely";

type Ambiente = Parameters<typeof criarAssistente>[0];

/** Os dois pedidos sobre uma reunião percorrem o mesmo caminho, cada um com o próprio andamento. */
const PEDIDOS = {
  resumo_reuniao: sql.table("meeting_summary_state"),
  [TRABALHO_DAS_SUGESTOES]: sql.table("meeting_suggestion_state"),
  [TRABALHO_DA_PROCURA_POR_REGRA]: sql.table("meeting_suggestion_state"),
} as const;
type Tipo = keyof typeof PEDIDOS;
const ehPedido = (tipo: string): tipo is Tipo => Object.hasOwn(PEDIDOS, tipo);

/** Os trabalhos das regras pessoais (ADR 0126), sobre a transcrição. Nenhum chama a IA. */
export const CHEGADA_PARA_REGRAS = "regra_reuniao";
export const APLICACAO_DAS_REGRAS = "regra_aplicar";

/** Liga a fonte pela porta de Arquivos; o Assistente decide se ela pode ser lida e enviada. */
export function criarResumoComIa(
  ambiente: Omit<Ambiente, "fontes" | "conexoes">,
  registro?: RegistroDeExclusoes,
) {
  const politica: Ambiente = {
    ...ambiente,
    fontes: [
      {
        modulo: "tarefas",
        titulo: "Tarefas",
        dados: "Títulos, descrições e prazos das tarefas escolhidas.",
      },
      {
        modulo: "notas",
        titulo: "Notas",
        dados: "Títulos e conteúdo das notas escolhidas.",
      },
      {
        modulo: "reunioes",
        titulo: "Reuniões",
        dados: "Trechos das transcrições escolhidas.",
        acesso: { soNoAplicativo: true, capacidadeDoAplicativo: "arquivos:ler" },
        ...fonteReunioesParaPerguntas(),
      },
      {
        modulo: "biblioteca",
        titulo: "Biblioteca",
        dados: "Dados dos livros e dos registros de leitura escolhidos.",
      },
      {
        modulo: "arquivos",
        titulo: "Drive",
        dados: "Texto dos arquivos escolhidos, incluindo transcrições de reuniões.",
        async ler(contexto: Contexto, registros: readonly Id[]) {
          if (registros.length !== 1 || !registros[0]) return null;
          const transcricao = await transcricaoParaIa(
            contexto.banco,
            contexto.titular,
            registros[0],
          );
          if (!transcricao) return null;
          return dividirFalas(
            transcricao.utterances.map(({ id, text }) => ({ id, texto: text })),
            16000,
          ).map((parte) => JSON.stringify(parte));
        },
      },
    ],
    conexoes: [
      {
        servico: "clickup",
        modulo: "clickup",
        permissao: "consultar_tarefas",
        dados: "Títulos e descrições das tarefas desta conexão do ClickUp.",
        acesso: { soNoAplicativo: true, capacidadeDoAplicativo: "clickup.ler" },
        ...fonteClickUpParaPerguntas(),
      },
    ],
  };
  const ia = criarAssistente(politica);
  let regras: Regras | undefined;
  const agendarRegra = async (contexto: Contexto, tipo: string, documento: Id) => {
    if (!ambiente.ids || !(await regras?.haRegraAtiva(contexto))) return;
    await agendar(contexto, {
      id: ambiente.ids.novo(),
      modulo: "assistente",
      tipo,
      entidade: documento,
    });
  };
  const prever = async (contexto: Contexto, id: Id) => {
    if (!contexto.temCapacidade?.("assistente.ler")) return { codigo: "indisponivel" as const };
    if (
      (await desativadoPelaPessoa(contexto, "assistente")) ||
      (await desativadoPelaPessoa(contexto, "reunioes"))
    )
      return { codigo: "indisponivel" as const };
    return ia.prever({
      titular: contexto.titular,
      fuso: contexto.fuso,
      fontes: [{ fonte: { modulo: "arquivos" }, registros: [id] }],
    });
  };
  type PreparadoDaRegra =
    | { regra: "chegada"; documento: Id; previsao: { codigo: string; centavos?: number } }
    | { regra: "aplicacao"; documento: Id };
  type Preparado = {
    regra?: never;
    tipo: Tipo;
    request: Id;
    transcricao: Id;
    confirmar: ((contexto: Contexto) => Promise<boolean>) | null;
  };
  const retiradas = trabalhoDeRetiradas(registro);
  const trabalho: Trabalho<Preparado | PreparadoDaRegra | RetiradaPreparada | null | undefined> & {
    desistir(contexto: Contexto, alvo: Alvo): Promise<void>;
  } = {
    async permitido(contexto, alvo) {
      if (alvo.tipo === EXCLUSAO_DA_CONVERSA) return true;
      await exigirModuloLigado(undefined, { id: "reunioes" }, contexto);
      return true;
    },
    // Na mesma ordem dos comandos, que travam o contador e depois a fila.
    antesDaPosse: travarContadorDeMudancas,
    async preparar({ tipo, id: request }, ler) {
      if (tipo === EXCLUSAO_DA_CONVERSA) return retiradas.preparar?.({ tipo, id: request }, ler);
      if (tipo === APLICACAO_DAS_REGRAS)
        return { regra: "aplicacao" as const, documento: identificador(request) };
      if (tipo === CHEGADA_PARA_REGRAS) {
        const documento = identificador(request);
        const pessoa = await ler(async (contexto) =>
          (await regras?.interessadas(contexto, documento))?.length
            ? { titular: contexto.titular, fuso: contexto.fuso }
            : null,
        );
        if (!pessoa) return;
        // A previsão lê o banco por fora desta transação: só enxerga o que já foi gravado.
        const previsao = await ia.prever({
          ...pessoa,
          fontes: [{ fonte: { modulo: "arquivos" }, registros: [documento] }],
        });
        return { regra: "chegada" as const, documento, previsao };
      }
      if (!ehPedido(tipo)) return;
      const andamento = PEDIDOS[tipo];
      const pessoa = await ler(async ({ titular, fuso }) => ({ titular, fuso }));
      const tomada = await ambiente.banco.comoPessoa(pessoa.titular, async (banco) => {
        await travarContadorDeMudancas({
          banco,
          titular: pessoa.titular,
          fuso: pessoa.fuso,
          agora: ambiente.relogio.agora(),
        });
        const { rows } = await sql<{
          transcript_id: string;
          source_revision: number;
          estimated_cents: number;
        }>`
          UPDATE ${andamento} SET status='executando', changed_at=${ambiente.relogio.agora()}, changed_channel='trabalho'
          WHERE owner_id=${pessoa.titular} AND request_id=${request} AND status='gerando'
          RETURNING id AS transcript_id, source_revision, estimated_cents
        `.execute(banco);
        return rows[0] ?? null;
      });
      if (!tomada) {
        // A retomada de uma posse vencida nunca repete uma chamada de custo incerto.
        const anterior = await ler(async ({ banco, titular }) => {
          const { rows } = await sql<{ id: string }>`
            SELECT id FROM ${andamento}
            WHERE owner_id=${titular} AND request_id=${request} AND status='executando'
          `.execute(banco);
          return rows[0] ?? null;
        });
        return anterior
          ? { tipo, request, transcricao: identificador(anterior.id), confirmar: null }
          : undefined;
      }
      const id = identificador(tomada.transcript_id);
      const preparo: Preparado = { tipo, request, transcricao: id, confirmar: null };
      // A posse pode ter sido pedida para uma revisão que já deixou de existir.
      const atual = await ler(({ banco, titular }) => transcricaoParaIa(banco, titular, id));
      if (!atual || atual.revision !== tomada.source_revision) return preparo;
      await ia.executar({
        titular: pessoa.titular,
        fuso: pessoa.fuso,
        fontes: [{ fonte: { modulo: "arquivos" }, registros: [id] }],
        operacao: tipo === TRABALHO_DA_PROCURA_POR_REGRA ? TRABALHO_DAS_SUGESTOES : tipo,
        maximoEmCentavos: tomada.estimated_cents,
        async podeEnviar(contexto, carga) {
          if (
            (await desativadoPelaPessoa(contexto, "assistente")) ||
            (await desativadoPelaPessoa(contexto, "reunioes"))
          )
            return false;
          // Regra desligada, suspensa ou pausada depois de pedir: nada é enviado.
          if (
            tipo === TRABALHO_DA_PROCURA_POR_REGRA &&
            !(await regras?.interessadas(contexto, id))?.length
          )
            return false;
          const atual = await transcricaoParaIa(contexto.banco, contexto.titular, id);
          if (!atual || atual.revision !== tomada.source_revision) return false;
          const partes = dividirFalas(
            atual.utterances.map(({ id, text }) => ({ id, texto: text })),
            16000,
          ).map((parte) => JSON.stringify(parte));
          if (
            partes.length !== carga.length ||
            partes.some((parte, i) => parte !== carga[i]?.texto)
          )
            return false;
          const { rows } = await sql`
            SELECT 1 FROM ${andamento} WHERE owner_id=${contexto.titular} AND id=${id}
              AND request_id=${request} AND status='executando' AND source_revision=${tomada.source_revision}
          `.execute(contexto.banco);
          return rows.length === 1;
        },
        interpretar: (texto) => texto,
        adiar: (confirmar) => {
          preparo.confirmar = confirmar;
        },
        async gravar(contexto, texto) {
          const { rows } = await sql<{ request_id: string; source_revision: number }>`
            SELECT request_id, source_revision FROM ${andamento}
            WHERE owner_id=${contexto.titular} AND id=${id} AND status='executando' FOR UPDATE
          `.execute(contexto.banco);
          if (rows[0]?.request_id !== request || rows[0].source_revision !== tomada.source_revision)
            throw new Error("Pedido substituído.");
          if (tipo !== "resumo_reuniao") {
            await gravarSugestoes(contexto, {
              request,
              transcricao: id,
              revisao: tomada.source_revision,
              resposta: texto,
            });
            // Em trabalho à parte: um erro da regra não desfaz a procura já paga.
            await agendarRegra(contexto, APLICACAO_DAS_REGRAS, id);
          } else {
            const transcricao = await transcricaoParaIa(contexto.banco, contexto.titular, id);
            if (!transcricao || transcricao.revision !== tomada.source_revision)
              throw new Error("Revisão alterada.");
            const pontos = lerResumo(
              texto,
              transcricao.utterances.map((fala) => fala.id),
            );
            if (!pontos) throw new Error("Resposta inválida.");
            await sql`INSERT INTO meeting_derivatives (owner_id,id,transcript_id,source_revision,kind,content,created_at)
              VALUES (${contexto.titular},${request},${id},${tomada.source_revision},'resumo',${JSON.stringify({ pontos })}::jsonb,${contexto.agora})
              ON CONFLICT (owner_id, transcript_id) WHERE kind='resumo'
              DO UPDATE SET content=EXCLUDED.content, source_revision=EXCLUDED.source_revision,
                created_at=EXCLUDED.created_at, version=meeting_derivatives.version+1`.execute(
              contexto.banco,
            );
          }
          await sql`UPDATE ${andamento} SET status='pronto', version=version+1, changed_at=${contexto.agora}, changed_channel='trabalho'
            WHERE owner_id=${contexto.titular} AND id=${id} AND request_id=${request}`.execute(
            contexto.banco,
          );
        },
      });
      return preparo;
    },
    async desistir(contexto, alvo) {
      if (!ehPedido(alvo.tipo)) return;
      await travarContadorDeMudancas(contexto);
      await sql`UPDATE ${PEDIDOS[alvo.tipo]} SET status='falhou', request_id=NULL, version=version+1,
        changed_at=${contexto.agora}, changed_channel='trabalho'
        WHERE owner_id=${contexto.titular} AND request_id=${alvo.id} AND status IN ('gerando','executando')`.execute(
        contexto.banco,
      );
    },
    async gravar(contexto, alvo, acoes, preparado) {
      if (!preparado) return;
      if ("regra" in preparado && preparado.regra !== undefined) {
        const { documento } = preparado;
        if (preparado.regra === "chegada")
          await regras?.analisar(contexto, documento, preparado.previsao);
        await regras?.aplicar(contexto, documento);
        return;
      }
      if ("tipo" in preparado && preparado.tipo === EXCLUSAO_DA_CONVERSA)
        return retiradas.gravar(contexto, alvo, acoes, preparado);
      if (!("transcricao" in preparado)) return;
      const id = preparado.transcricao;
      await travarContadorDeMudancas(contexto);
      let gravou = false;
      if (preparado.confirmar) {
        for (let tentativa = 0; tentativa < 2; tentativa++) {
          await sql`SAVEPOINT resultado_do_resumo`.execute(contexto.banco);
          try {
            gravou = await preparado.confirmar(contexto);
            await sql`RELEASE SAVEPOINT resultado_do_resumo`.execute(contexto.banco);
            break;
          } catch {
            await sql`ROLLBACK TO SAVEPOINT resultado_do_resumo`.execute(contexto.banco);
            await sql`RELEASE SAVEPOINT resultado_do_resumo`.execute(contexto.banco);
          }
        }
      }
      if (!gravou) {
        await sql`UPDATE ${PEDIDOS[preparado.tipo]} SET status='falhou',version=version+1,changed_at=${contexto.agora},changed_channel='trabalho'
          WHERE owner_id=${contexto.titular} AND id=${id} AND status='executando' AND request_id=${preparado.request}`.execute(
          contexto.banco,
        );
      }
    },
  };
  return {
    prever,
    /** A publicação chama ao receber uma transcrição; a análise roda depois, na fila. */
    aoChegarTranscricao: (contexto: Contexto, documento: Id) =>
      agendarRegra(contexto, CHEGADA_PARA_REGRAS, documento),
    modulo: moduloDoAssistente(politica, { trabalho, retomarTrabalho: retomarResumosDaReuniao }),
    moduloComPerguntas: (opcoes: OpcoesDasPropostas & OpcoesDasRegras) => {
      const comFontes = {
        ...politica,
        fontes: ligarFontesDaBusca(politica.fontes, opcoes.modulos ?? []),
      };
      const { acoesDisponiveis, registrarPropostas, apagarPropostasDaConversa } = opcoes;
      const portas =
        acoesDisponiveis && registrarPropostas && apagarPropostasDaConversa
          ? { acoesDisponiveis, registrarPropostas, apagarPropostasDaConversa }
          : undefined;
      regras = criarRegras(comFontes, opcoes);
      return moduloDoAssistente(comFontes, {
        ...opcoes,
        trabalho,
        retomarTrabalho: retomarResumosDaReuniao,
        ...(portas && {
          perguntaLivre: consultaDaPerguntaLivre(
            comFontes,
            portas,
            opcoes.modulos ?? [],
            opcoes.desligado,
          ),
          operacoesDeConversas: operacoesDasConversas(comFontes, portas, opcoes.desligado),
        }),
      });
    },
    paraPerguntas: (modulos: readonly ModuloNoServidor[]) =>
      criarAssistente({ ...politica, fontes: ligarFontesDaBusca(politica.fontes, modulos) }),
  };
}
