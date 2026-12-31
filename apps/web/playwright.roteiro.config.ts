/** O mesmo roteiro nas duas cascas, com um navegador de cada vez. */
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  exigirPortasLivres,
  origemDoRoteiro,
  origemDoRoteiroComEnvio,
  portas,
} from "@app/testes/portas";
import { defineConfig, devices } from "@playwright/test";
import type { OpcoesDoRoteiro } from "./roteiro/casca.ts";
import {
  COM_DATA_DE_HOJE,
  rodadaComDataDeHoje,
  roteirosDaPasta,
} from "./roteiro/relogio-das-capturas.ts";

const { roteiroNext, roteiroMemoria, roteiroComEnvio } = portas();
const NEXT = origemDoRoteiro();
const COM_ENVIO = origemDoRoteiroComEnvio();
const MEMORIA = `http://127.0.0.1:${roteiroMemoria}`;
const TELA = { width: 1440, height: 900 };
const CHROMIUM_EM_PORTUGUES = { launchOptions: { args: ["--lang=pt-BR"] } };
const provaDaGuardaLocal = "**/diagnostico.spec.ts";
const janelasDoDrive = "**/drive-janelas.spec.ts";
const rascunhoDeFinancas = "**/financas-rascunho.spec.ts";
const ignorar = (...outros: string[]) => outros;

/**
 * `roteiro:uso`: o servidor sobe como o ambiente de uso, com a compilação de
 * `roteiro:uso:compilar`, pasta descartável e as chaves desta execução.
 */
const emUso = process.env.ROTEIRO_USO === "1";
if (emUso) process.env.USO_PASTA ??= mkdtempSync(join(tmpdir(), "roteiro-uso-"));
const AMBIENTE_DE_USO = {
  USO_LOCAL: "1",
  USO_DIST: ".next-uso",
  CONEXOES_CHAVES: `1:${randomBytes(32).toString("base64")}`,
  EMAIL_SEGREDO: `1:${randomBytes(32).toString("hex")}`,
};

// Antes de o Playwright subir os servidores; os trabalhadores releem este arquivo com eles no ar.
if (process.env.TEST_WORKER_INDEX === undefined) {
  await exigirPortasLivres(roteiroNext, roteiroMemoria, ...(emUso ? [] : [roteiroComEnvio]));
  const pasta = new URL("./roteiro/", import.meta.url).pathname;
  if (rodadaComDataDeHoje(process.argv.slice(2), roteirosDaPasta(pasta))) {
    process.env[COM_DATA_DE_HOJE] = "1";
  }
}
const dataFixa = process.env.CAPTURAS === "1" && !process.env[COM_DATA_DE_HOJE];

function servidorNext(porta: number, origem: string, ambiente: Record<string, string> = {}) {
  return {
    command: `pnpm exec next start -H localhost -p ${porta}`,
    env: {
      DIAGNOSTICO_ATIVO: "1",
      ARQUIVOS_SIMULADOS: "1",
      ...(dataFixa && {
        NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require=./roteiro/relogio-de-capturas.cjs`,
      }),
      ...ambiente,
    },
    url: `${origem}/entrar`,
    reuseExistingServer: false,
  };
}

/**
 * O serviço comum roda como o publicado, sem envio de e-mail. Os casos de recuperação e de
 * confirmação abrem um segundo, com o provedor de faz de conta. O ambiente de uso já envia.
 */
const ONDE_ENVIA = emUso ? {} : { servidorComEnvio: COM_ENVIO };

export default defineConfig<OpcoesDoRoteiro>({
  testDir: "./roteiro",
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  outputDir: "../../test-results/roteiro",
  use: { locale: "pt-BR", timezoneId: "America/Sao_Paulo", viewport: TELA },
  projects: [
    {
      name: "next",
      testIgnore: ignorar("**/cor2-quadro.spec.ts"),
      use: { ...CHROMIUM_EM_PORTUGUES, ...ONDE_ENVIA, baseURL: NEXT, casca: "next" },
    },
    {
      name: "drive-webkit",
      testMatch: ["**/drive.spec.ts", janelasDoDrive],
      use: { ...devices["Desktop Safari"], viewport: TELA, baseURL: NEXT, casca: "next" },
    },
    {
      name: "memoria",
      testIgnore: ignorar(provaDaGuardaLocal, rascunhoDeFinancas),
      use: { ...CHROMIUM_EM_PORTUGUES, baseURL: MEMORIA, casca: "memoria" },
    },
    // O WebKit também confere a sessão, o Painel e as janelas na casca web.
    {
      name: "next-safari",
      testIgnore: ignorar(),
      testMatch: [
        "aceite.spec.ts",
        provaDaGuardaLocal,
        "aparencia.spec.ts",
        "agenda.spec.ts",
        "agenda-endereco.spec.ts",
        "projetos-endereco.spec.ts",
        "estudos.spec.ts",
        "reserva.spec.ts",
        "onboarding.spec.ts",
        "ajustes-ia.spec.ts",
        "botoes-de-foto.spec.ts",
        "captura-flutuante.spec.ts",
        "cadastro.spec.ts",
        "senha.spec.ts",
        "sessao-rascunho.spec.ts",
        "volta-depois-de-entrar.spec.ts",
        "cobertura.spec.ts",
        "politica.spec.ts",
        "historico-de-janela.spec.ts",
        "primeiro-botao-estavel.spec.ts",
        "letra-antes.spec.ts",
        "fidelidade-medidas.spec.ts",
        rascunhoDeFinancas,
        "financas-extrato.spec.ts",
        "painel.spec.ts",
        "tela-estreita.spec.ts",
        "tarefas*.spec.ts",
      ],
      use: {
        ...devices["Desktop Safari"],
        ...ONDE_ENVIA,
        viewport: TELA,
        baseURL: NEXT,
        casca: "next",
      },
    },
    // O motor do Safari, que é o da casca do Mac, trata foco e diálogo do seu jeito.
    {
      name: "safari",
      testIgnore: ignorar(provaDaGuardaLocal, rascunhoDeFinancas),
      use: { ...devices["Desktop Safari"], viewport: TELA, baseURL: MEMORIA, casca: "memoria" },
    },
  ],
  webServer: [
    servidorNext(roteiroNext, NEXT, emUso ? AMBIENTE_DE_USO : {}),
    ...(emUso
      ? []
      : [servidorNext(roteiroComEnvio, COM_ENVIO, { APP_ORIGEM: COM_ENVIO, EMAIL_SIMULADO: "1" })]),
    {
      command: `pnpm exec vite preview --config vite.roteiro.config.ts --host 127.0.0.1 --port ${roteiroMemoria}`,
      url: MEMORIA,
      reuseExistingServer: false,
    },
  ],
});
