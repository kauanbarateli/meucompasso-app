import { identificador } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import { desativadoPelaPessoa } from "@app/servidor/interruptores";
import type {
  Canal,
  Comando,
  Consulta,
  Contexto,
  Entidade,
  ModuloNoServidor,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import { respostaDaPerguntaLivre, semEntrada } from "../contrato.ts";
import { chaveDaFonte } from "../dominio.ts";
import {
  apagarConversa,
  type Conversa,
  type IntegracaoDePropostas,
  lerConversa,
} from "./conversas.ts";
import { fontesDisponiveis } from "./fontes.ts";
import { perguntarAoRegistro, registrarPerguntas } from "./perguntas.ts";
import type { PoliticaDaIa } from "./politica.ts";

/** Histórico é leitura da própria pessoa; conserva as permissões nativas atuais. */
export function operacoesDasConversas(
  politica: PoliticaDaIa,
  propostas: Pick<IntegracaoDePropostas, "apagarPropostasDaConversa">,
  desligado?: (modulo: string) => Promise<unknown>,
  modulos: readonly ModuloNoServidor[] = [],
) {
  const perguntas = registrarPerguntas(modulos);
  const entidade: Entidade = {
    tipo: "conversaDoAssistente",
    async ler(contexto, id) {
      const conversa = await lerConversa(contexto, id);
      return (
        conversa && {
          versao: conversa.version,
          campos: {},
          canal: conversa.changed_channel as Canal,
          alteradoEm: instante(conversa.changed_at.toISOString()),
        }
      );
    },
    async inserir() {
      throw new Error("A conversa nasce na pergunta.");
    },
    async atualizar() {
      throw new Error("A conversa não é editada por comando.");
    },
    async remover(contexto, id) {
      await apagarConversa(contexto, id, propostas);
    },
  };
  const apagarConversaDoAssistente: Comando = {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "assistente.escrever",
    operacao: "excluir",
    entidade,
  };
  const conversasDoAssistente: Consulta<object, object> = {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "assistente.ler",
    entrada: semEntrada,
    async carregar(contexto: Contexto) {
      const { rows } = await sql<Conversa>`
        SELECT id, question, state, response, version, created_at, changed_at, changed_channel
        FROM assistant_conversations WHERE owner_id = ${contexto.titular}
          AND created_at >= ${contexto.agora}::timestamptz - interval '90 days'
        ORDER BY created_at DESC, id DESC LIMIT 100`.execute(contexto.banco);
      const fontes = await fontesDisponiveis(politica, contexto);
      const acessiveis = new Map<string, (typeof fontes)[number]>();
      for (const fonte of fontes) {
        if (
          !fonte.modulo ||
          !fonte.acesso ||
          !fonte.ler ||
          contexto.alcanca?.(fonte.acesso) !== true
        )
          continue;
        if (await desativadoPelaPessoa(contexto, fonte.modulo)) continue;
        if (await desligado?.(fonte.modulo)) continue;
        acessiveis.set(chaveDaFonte(fonte.fonte), fonte);
      }
      const precisaDeHoje = rows.some((linha) => {
        const resposta = respostaDaPerguntaLivre.safeParse(linha.response);
        return (
          resposta.success && resposta.data.referencias.some((item) => item.fonte === "pronta:hoje")
        );
      });
      const hoje = precisaDeHoje
        ? await perguntarAoRegistro(
            contexto,
            perguntas,
            "hoje",
            async (modulo) =>
              !(await desativadoPelaPessoa(contexto, modulo)) && !(await desligado?.(modulo)),
          )
        : null;
      const registrosDeHoje = new Map(
        hoje?.situacao === "encontrada"
          ? hoje.registros.map((item) => [item.id, { titulo: item.titulo, destino: item.destino }])
          : [],
      );
      const conversas = [];
      for (const linha of rows) {
        const resposta = respostaDaPerguntaLivre.safeParse(linha.response);
        let pronta = resposta.success ? resposta.data : null;
        if (pronta) {
          const referencias = [];
          for (const referencia of pronta.referencias) {
            const fonte = acessiveis.get(referencia.fonte);
            const destino =
              referencia.fonte === "pronta:hoje"
                ? registrosDeHoje.get(identificador(referencia.id))
                : await fonte?.referenciar?.(contexto, identificador(referencia.id));
            if (!destino && referencia.fonte === "pronta:hoje" && hoje?.situacao === "encontrada") {
              referencias.push({ ...referencia, titulo: "Tarefa" });
              continue;
            }
            if (!destino) {
              pronta = null;
              break;
            }
            referencias.push({ ...referencia, ...destino });
          }
          if (pronta) pronta = { ...pronta, referencias };
        }
        conversas.push({
          id: linha.id,
          pergunta: linha.question,
          estado: linha.state,
          version: linha.version,
          criadaEm: linha.created_at.toISOString(),
          resposta: pronta,
        });
      }
      return { conversas };
    },
    montar: (dados) => dados,
  };
  return { comandos: { apagarConversaDoAssistente }, consultas: { conversasDoAssistente } };
}
