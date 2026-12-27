/** Junta os módulos, o banco e a identidade na API e na fila. Regra não mora aqui. */
import { createHmac, randomBytes, randomFillSync } from "node:crypto";
import { isIP } from "node:net";
import { criarAgendaNoServidor } from "@app/agenda/servidor";
import { arquivosNoServidor, criarArquivosNoServidor } from "@app/arquivos/servidor";
import { moduloDoAssistente } from "@app/assistente/servidor";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import type { Relogio } from "@app/base/relogio";
import { instante } from "@app/base/tempo";
import { bibliotecaNoServidor } from "@app/biblioteca/servidor";
import { criarCofreNoServidor } from "@app/cofre/servidor";
import { type EnviarEmail, simularEnvioDeEmail } from "@app/conectores/email";
import { criarConexoes, moduloDeConexoes } from "@app/conexoes/servidor";
import { contaNoServidor } from "@app/conta/servidor";
import { habitosNoServidor } from "@app/habitos/servidor";
import { reunioesNoServidor } from "@app/reunioes/servidor";
import {
  type Api,
  criarApi,
  type Diagnostico,
  type FontesDaApi,
  recusarPorVersao,
} from "@app/servidor/api";
import { type Banco, criarBanco } from "@app/servidor/banco";
import { criarRecebimentoDeDiagnostico } from "@app/servidor/diagnostico";
import { criarApiDeExportacao, criarExportacao, moduloDosPacotes } from "@app/servidor/exportacao";
import { criarIdentidade, type Identidade, type Sessao } from "@app/servidor/identidade";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import { criarSegredos, lerChaves } from "@app/servidor/segredos";
import { criarExecutor, type Executor } from "@app/servidor/trabalhos";
import { tarefasNoServidor } from "@app/tarefas/servidor";
// Com a extensão, o Node sem o Next também resolve: o roteiro da autorização monta a rota.
import { after } from "next/server.js";
import { FORA_DA_EXPORTACAO } from "../exportacao-configuracao.ts";
import { exigidos } from "../legal/textos.ts";
import { TELAS_DO_DIAGNOSTICO } from "../telas/telas-do-diagnostico.ts";
import { CAPACIDADES_DOS_APLICATIVOS } from "./aplicativos.ts";
import { type ArmazenamentoDaWeb, criarArmazenamentoDaWeb } from "./armazenamento.ts";
import { montarDiagnostico } from "./diagnostico.ts";
import { provedoresConfigurados, provedoresDeDesenvolvimento } from "./registro-provedores.ts";
import { criarRotasDeConexao } from "./rotas-de-conexao.ts";

const relogio = { agora: () => instante(new Date().toISOString()) };
const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
const registrar = (registro: object) => console.log(JSON.stringify(registro));
const chaveDaRede = randomBytes(32);
const origemDaRede = (pedido: Request) => {
  if (process.env.VERCEL !== "1") return null;
  const endereco = pedido.headers.get("x-vercel-forwarded-for");
  return endereco && isIP(endereco)
    ? createHmac("sha256", chaveDaRede).update(endereco).digest("hex")
    : null;
};
const agendaNoServidor = criarAgendaNoServidor(registrar);

export const CONTA = contaNoServidor;
export function cofreLiberado(titular: string): boolean {
  return (process.env.COFRE_CONTAS_DE_TESTE ?? "")
    .split(",")
    .some((id) => id.trim().toLowerCase() === titular);
}

export const MODULOS = [
  contaNoServidor,
  tarefasNoServidor,
  habitosNoServidor,
  agendaNoServidor,
  bibliotecaNoServidor,
  arquivosNoServidor,
  reunioesNoServidor,
  moduloDosPacotes,
  moduloDeConexoes({ provedores: [], segredos: criarSegredos(null), ids, registrar }),
  criarCofreNoServidor(cofreLiberado),
  moduloDoAssistente({
    fontes: [
      {
        modulo: "tarefas",
        titulo: "Tarefas",
        dados: "Títulos, descrições e prazos das tarefas escolhidas.",
      },
      {
        modulo: "biblioteca",
        titulo: "Biblioteca",
        dados: "Dados dos livros e dos registros de leitura escolhidos.",
      },
      { modulo: "arquivos", titulo: "Drive", dados: "Texto dos arquivos escolhidos." },
    ],
    conexoes: [],
  }),
] as const;
/** O app instalado mais antigo que o serviço ainda atende. Só muda aqui. */
export const VERSOES_MINIMAS = { app: "0.1.0", contrato: 1 } as const;

/** Configura os módulos que precisam do ambiente e preserva a ordem do registro. */
export function comConfigurados(
  modulos: readonly ModuloNoServidor[],
  substitutos: readonly ModuloNoServidor[],
): ModuloNoServidor[] {
  for (const { id } of substitutos) {
    if (!modulos.some((modulo) => modulo.id === id)) {
      throw new Error(`Módulo configurado fora de MODULOS: ${id}.`);
    }
  }
  const porId = new Map(substitutos.map((modulo) => [modulo.id, modulo]));
  return modulos.map((modulo) => porId.get(modulo.id) ?? modulo);
}

function exigirAmbiente(nome: string): string {
  const valor = process.env[nome];
  if (!valor) throw new Error(`Falta a variável de ambiente ${nome}.`);
  return valor;
}

interface Montagem {
  api: Api;
  receberDiagnostico: ReturnType<typeof criarRecebimentoDeDiagnostico> | null;
  apiDeExportacao: ReturnType<typeof criarApiDeExportacao>;
  fontes: FontesDaApi & { armazenamento?: ArmazenamentoDaWeb["porta"] };
  armazenamento: ArmazenamentoDaWeb | undefined;
  /**
   * A mesma API para a primeira pintura, com a sessão que ela já leu: a conta continua
   * conferida, e a sessão não é lida de novo. Só para o pedido de que a sessão saiu.
   */
  apiDaPintura: (sessao: Sessao) => Api;
  executor: Executor;
  rotasDeConexao: ReturnType<typeof criarRotasDeConexao>;
  simulados: ReturnType<typeof provedoresDeDesenvolvimento>;
  identidade: Identidade;
  caixaDeEmail: ReturnType<typeof simularEnvioDeEmail> | null;
  enviarEmail?: EnviarEmail;
  banco: Banco;
  relogio: Relogio;
  origem: string;
}

export function montar(receberDiagnostico?: (registro: Diagnostico) => void): Montagem {
  // O endereço é o do papel do serviço. Com o papel que migra, a API recusa atender.
  const connectionString = exigirAmbiente("BANCO_SERVICO_URL");
  const banco = criarBanco({ connectionString });
  const origem = exigirAmbiente("APP_ORIGEM");
  const armazenamento = criarArmazenamentoDaWeb(
    process.env,
    origem,
    () => new Date(relogio.agora()),
  );
  const identidade = criarIdentidade({
    conexoes: banco.conexoes,
    segredo: exigirAmbiente("SESSAO_SEGREDO"),
    origem,
    capacidadesDosAplicativos: CAPACIDADES_DOS_APLICATIVOS,
  });
  const chave = exigirAmbiente("RECIBO_CHAVE");
  const chaves = process.env.CONEXOES_CHAVES ? lerChaves(process.env.CONEXOES_CHAVES) : null;
  const simulados =
    process.env.NODE_ENV !== "production" && chaves ? provedoresDeDesenvolvimento(origem) : [];
  const aceitesExigidos = exigidos();
  const reais = chaves
    ? provedoresConfigurados(
        process.env,
        (pedido) => fetch(pedido),
        () => Date.parse(relogio.agora()),
      )
    : [];
  const conexoes = criarConexoes({
    banco,
    conta: CONTA,
    aceitesExigidos,
    provedores: [
      ...simulados.filter((p) => !reais.some((real) => real.servico === p.servico)),
      ...reais,
    ],
    segredos: criarSegredos(chaves),
    relogio,
    ids,
    retorno: (servico) => new URL(`/api/conexoes/${servico}/retorno`, origem).href,
    registrar,
  });
  const bancoDoExecutor = criarBanco({ connectionString, max: MODULOS.length * 5 + 1 });
  const modulos = comConfigurados(MODULOS, [
    conexoes.modulo,
    criarArquivosNoServidor({
      disponivel: Boolean(armazenamento),
      ...(armazenamento && {
        banco: bancoDoExecutor,
        armazenamento: armazenamento.porta,
      }),
    }),
  ]);
  const diagnostico = montarDiagnostico({ connectionString, modulos, relogio });
  const registrarDaOperacao = receberDiagnostico ?? diagnostico.registrar;
  const fontes: Montagem["fontes"] = {
    aceitesExigidos,
    banco,
    sessoes: identidade,
    conta: CONTA,
    modulos,
    relogio,
    ids,
    origem,
    chave,
    registrar: registrarDaOperacao,
    diagnostico: diagnostico.metadados,
    gatilho: () => after(() => executor.disparar()),
    ...(armazenamento && { armazenamento: armazenamento.porta }),
    versoesMinimas: VERSOES_MINIMAS,
  };
  const exportacao = criarExportacao(fontes, {
    exclusoes: FORA_DA_EXPORTACAO,
    ...(armazenamento && { armazenamento: armazenamento.porta }),
  });
  const executor = criarExecutor({
    // Cada trabalho segura uma conexão enquanto roda: à parte, para não faltar a quem pede.
    // Cabem os cinco de cada módulo e a tomada.
    banco: bancoDoExecutor,
    conta: CONTA,
    modulos: comConfigurados(modulos, [exportacao.modulo]),
    relogio,
    ids,
    chave,
    registrar: registrarDaOperacao,
    diagnostico: diagnostico.metadados,
    manterDiagnostico: diagnostico.manter,
    ...(armazenamento && { armazenamento: armazenamento.porta }),
  });
  const apiDeExportacao = criarApiDeExportacao(fontes, identidade, exportacao);
  const api = criarApi(fontes);
  const apiDaPintura = (sessao: Sessao) =>
    criarApi({ ...fontes, sessoes: { sessaoDe: async () => sessao } });
  const rotasDeConexao = criarRotasDeConexao({ ...fontes, aceitesExigidos, conexoes });
  const caixaDeEmail = process.env.NODE_ENV === "production" ? null : simularEnvioDeEmail();
  const enviarEmail: EnviarEmail | undefined = caixaDeEmail
    ? (mensagem) => {
        const entregar = async () => {
          const inicio = performance.now();
          let codigo = "enviado";
          try {
            await caixaDeEmail.enviar(mensagem);
          } catch {
            codigo = "envio_indisponivel";
          }
          registrar({
            evento: "email",
            tipo: mensagem.tipo,
            duracao_ms: Math.round(performance.now() - inicio),
            codigo,
            contagem: 1,
          });
        };
        // Os testes chamam o tratador diretamente, sem o ciclo de resposta do Next.
        if (process.env.NODE_ENV === "test") setImmediate(() => void entregar());
        else after(entregar);
      }
    : undefined;
  return {
    api,
    receberDiagnostico: diagnostico.ativo
      ? criarRecebimentoDeDiagnostico({
          origem,
          origemDaRede,
          telas: TELAS_DO_DIAGNOSTICO,
          relogio,
          gerarId: ids.novo,
          registrar: (registro) => {
            registro.versao = diagnostico.metadados.versao;
            diagnostico.registrar(registro);
          },
        })
      : null,
    apiDeExportacao,
    fontes,
    apiDaPintura,
    executor,
    identidade,
    caixaDeEmail,
    ...(enviarEmail && { enviarEmail }),
    banco,
    relogio,
    origem,
    armazenamento,
    rotasDeConexao,
    simulados,
  };
}

let montada: Montagem | null = null;

/** Montada no primeiro pedido: compilar a aplicação não exige ambiente nenhum. */
export function montagem(): Montagem {
  montada ??= montar();
  return montada;
}

export const api = (): Api => montagem().api;

export const atenderAgendador = async (pedido: Request) =>
  recusarPorVersao(pedido, VERSOES_MINIMAS) ??
  montagem().executor.atender(pedido, process.env.CRON_SECRET);
