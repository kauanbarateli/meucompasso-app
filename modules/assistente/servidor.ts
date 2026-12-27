import { instante } from "@app/base/tempo";
import { desativadoPelaPessoa } from "@app/servidor/interruptores";
import {
  type Consulta,
  type Contexto,
  definirServidor,
  type Excluidos,
  reabrirCancelados,
  SEM_PENDENCIAS,
  type Trabalho,
} from "@app/servidor/modulo";
import { type AjustesDaIa, formatoDaFonte, semEntrada } from "./contrato.ts";
import { reservarNoTeto, validarFontesDoAssistente } from "./dominio.ts";
import type { IntegracaoDePropostas } from "./lib/conversas.ts";
import type { operacoesDasConversas } from "./lib/conversas-comandos.ts";
import {
  type AmbienteDaIa,
  executarIa,
  type PedidoDaIa,
  type PedidoDePrevisao,
  preverIa,
} from "./lib/executar.ts";
import {
  corresponde,
  fonteEstaAutorizada,
  fontesDisponiveis,
  permissoesDaIa,
} from "./lib/fontes.ts";
import { inventario } from "./lib/inventario.ts";
import type { consultaDaPerguntaLivre } from "./lib/pergunta-livre.ts";
import { perguntarAoRegistro, registrarPerguntas } from "./lib/perguntas.ts";
import { comandosDaIa } from "./lib/permissoes.ts";
import type { PoliticaDaIa } from "./lib/politica.ts";
import { criarPropostas, type OpcoesDasPropostas } from "./lib/propostas.ts";
import { operacoesDasPropostas } from "./lib/propostas-comandos.ts";
import { criarRegras, type OpcoesDasRegras } from "./lib/regras.ts";
import { operacoesDasRegras } from "./lib/regras-comandos.ts";
import {
  comprometido,
  dadosDoAssistente,
  limparConversas,
  limparReservasAntigas,
  mesDaIa,
} from "./lib/uso.ts";

export type { IntegracaoDePropostas } from "./lib/conversas.ts";
export { operacoesDasConversas } from "./lib/conversas-comandos.ts";
export type { PedidoDaIa, ResultadoDaIa } from "./lib/executar.ts";
export { ligarFontesDaBusca } from "./lib/fontes-da-busca.ts";
export { consultaDaPerguntaLivre } from "./lib/pergunta-livre.ts";
export type { ConfiguracaoDaIa, ContaRegistrada, FonteRegistrada } from "./lib/politica.ts";
export {
  criarPropostas,
  type OpcoesDasPropostas,
  type Propostas,
  propostasParaAvisos,
} from "./lib/propostas.ts";
export {
  AVISO_DA_REGRA,
  criarRegras,
  type OpcoesDasRegras,
  type Regras,
  regrasParaAvisos,
} from "./lib/regras.ts";
export {
  EXCLUSAO_DA_CONVERSA,
  type RetiradaPreparada,
  trabalhoDeRetiradas,
} from "./lib/retiradas.ts";

function proximaViradaUtc(mes: string) {
  const proximo = new Date(`${mes}-01T00:00:00.000Z`);
  proximo.setUTCMonth(proximo.getUTCMonth() + 1);
  return instante(proximo.toISOString());
}

function ajustesDaIa(politica: PoliticaDaIa): Consulta<object, AjustesDaIa> {
  return {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "assistente.ler",
    entrada: semEntrada,
    async carregar(contexto) {
      const configuracao = politica.configuracao;
      const fontes = await fontesDisponiveis(politica, contexto);
      const permissoes = await permissoesDaIa(contexto);
      const teto = configuracao?.tetoEmCentavos ?? null;
      const saldo =
        teto === null
          ? "sem_teto"
          : reservarNoTeto(teto, await comprometido(contexto, mesDaIa(contexto)), 0);
      return {
        status: configuracao ? (saldo === "reservado" ? "disponivel" : saldo) : "indisponivel",
        policy: configuracao?.politica ?? null,
        provider: configuracao?.fornecedor ?? null,
        retention: configuracao?.retencao ?? null,
        renews_at: teto === null ? null : proximaViradaUtc(mesDaIa(contexto)),
        timezone: contexto.fuso,
        sources: fontes.map((disponivel) => {
          const linha = permissoes.find((permissao) => corresponde(permissao, disponivel));
          return {
            source: formatoDaFonte(disponivel.fonte),
            label: disponivel.titulo,
            data: disponivel.dados,
            authorized: fonteEstaAutorizada(linha, disponivel, configuracao?.politica),
            available: Boolean(disponivel.ler),
            permission: linha
              ? {
                  id: linha.id,
                  version: linha.version,
                  enabled: linha.enabled,
                  policy: linha.policy,
                }
              : null,
          };
        }),
      };
    },
    montar: (linhas) => linhas,
  };
}

export function moduloDoAssistente(
  politica: PoliticaDaIa,
  opcoes: OpcoesDasPropostas &
    OpcoesDasRegras &
    Partial<IntegracaoDePropostas> & {
      trabalho?: Trabalho;
      retomarTrabalho?: (contexto: Contexto) => Promise<void>;
      perguntaLivre?: ReturnType<typeof consultaDaPerguntaLivre>;
      operacoesDeConversas?: ReturnType<typeof operacoesDasConversas>;
    } = {},
) {
  const { trabalho } = opcoes;
  validarFontesDoAssistente(politica.fontes);
  const perguntas = registrarPerguntas(opcoes.modulos ?? []);
  const porta = criarPropostas(opcoes);
  const propostas = operacoesDasPropostas(porta, opcoes);
  const regras = criarRegras(politica, opcoes);
  const pessoais = operacoesDasRegras(regras);
  return definirServidor({
    id: "assistente",
    desativacao: {
      desativavel: true,
      para: {
        conexoes: ["Uso dos seus dados pela inteligência artificial"],
        avisos: [],
        trabalhos: trabalho ? ["Geração de resumos de reuniões"] : [],
      },
      pausar: SEM_PENDENCIAS,
      segue: async (_contexto, alvo) => alvo.tipo === "exclusao_conversa",
      retomar: trabalho
        ? async (contexto: Contexto) => {
            await opcoes.retomarTrabalho?.(contexto);
            await reabrirCancelados(contexto, "assistente");
          }
        : SEM_PENDENCIAS,
    },
    inventario,
    ...(trabalho && { trabalho }),
    comandos: {
      ...comandosDaIa(politica, regras.suspenderPorFonte),
      ...propostas.comandos,
      ...pessoais.comandos,
      ...opcoes.operacoesDeConversas?.comandos,
    },
    consultas: {
      ...propostas.consultas,
      ...pessoais.consultas,
      ...opcoes.operacoesDeConversas?.consultas,
      ...(opcoes.perguntaLivre && { perguntaLivre: opcoes.perguntaLivre }),
      ajustesDeIa: ajustesDaIa(politica),
      respostaProntaDeHoje: {
        soNoAplicativo: true,
        capacidadeDoAplicativo: "assistente.ler",
        entrada: semEntrada,
        async carregar(contexto: Contexto) {
          const resposta = await perguntarAoRegistro(
            contexto,
            perguntas,
            "hoje",
            async (modulo) =>
              !(await desativadoPelaPessoa(contexto, modulo)) &&
              !(await opcoes.desligado?.(modulo)),
          );
          if (resposta.situacao !== "encontrada") return resposta;
          return {
            ...resposta,
            registros: resposta.registros.map(
              ({ id, titulo, destino, hora, origem, atrasada }) => ({
                id,
                titulo,
                destino,
                hora,
                ...(origem && { origem }),
                ...(atrasada && { atrasada }),
              }),
            ),
          };
        },
        montar: (resposta: unknown) => resposta,
      },
      respostaProntaDeAvisos: {
        soNoAplicativo: true,
        capacidadeDoAplicativo: "assistente.ler",
        entrada: semEntrada,
        async carregar(contexto: Contexto) {
          return perguntarAoRegistro(
            contexto,
            perguntas,
            "avisos",
            async (modulo) =>
              !(await desativadoPelaPessoa(contexto, modulo)) &&
              !(await opcoes.desligado?.(modulo)),
          );
        },
        montar: (resposta: unknown) => resposta,
      },
    },
    dadosDaConta: dadosDoAssistente(regras.nomear),
    excluidos: {
      prazoEmDias: 0,
      async apagarAnteriores(contexto) {
        if (opcoes.apagarPropostasDaConversa)
          await limparConversas(contexto, opcoes.apagarPropostasDaConversa);
        await limparReservasAntigas(contexto);
        await porta.limpar(contexto);
      },
    } satisfies Excluidos,
  });
}

export function criarAssistente(ambiente: AmbienteDaIa) {
  const config = ambiente.configuracao;
  if (
    config &&
    (!config.fornecedor.trim() ||
      !config.retencao.trim() ||
      !config.politica.trim() ||
      config.politica.length > 120 ||
      (config.tetoEmCentavos !== null &&
        (!Number.isSafeInteger(config.tetoEmCentavos) || config.tetoEmCentavos < 0)) ||
      (config.prazoMs !== undefined &&
        (!Number.isInteger(config.prazoMs) || config.prazoMs < 1 || config.prazoMs > 120_000)))
  ) {
    throw new Error("Configuração de inteligência artificial inválida.");
  }

  return {
    modulo: moduloDoAssistente(ambiente),
    prever: (pedido: PedidoDePrevisao) => preverIa(ambiente, pedido),
    executar: <T>(pedido: PedidoDaIa<T>) => executarIa(ambiente, pedido),
  };
}
