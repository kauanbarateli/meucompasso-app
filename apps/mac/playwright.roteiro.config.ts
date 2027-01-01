/** O roteiro de `@app/web`, o mesmo, contra o pacote do Mac com a ponte simulada. */
import { portas } from "@app/testes/portas";
import { defineConfig, devices } from "@playwright/test";
import type { OpcoesDoRoteiro } from "../web/roteiro/casca.ts";

const { roteiroMac } = portas();
const PACOTE = `http://127.0.0.1:${roteiroMac}`;
const TELA = { width: 1440, height: 900 };
// Os três cenários da casca em memória que a do Mac não roda, cada um com a sua prova em
// `roteiro/`. A memória não cobre a tela quando a sessão é recusada; a do Mac cobre.
const SEM_COBERTURA = /consulta sem sessão não tira ninguém da tela/;
// O mesmo com texto novo a aceitar: o caminho do app está em `roteiro/google-drive.spec.ts`.
const ACEITE_SEM_COBERTURA = /explica o aceite pendente e volta à confirmação/;
// A memória segura a janela por um sinal de prova; a do Mac segura enquanto está coberta.
const SEGURADA_POR_FORA = /a casca pode segurar a janela por fora/;
const SO_NA_MEMORIA = [SEM_COBERTURA, ACEITE_SEM_COBERTURA, SEGURADA_POR_FORA];
// O que só o site tem, caso a caso: um caso novo no mesmo arquivo continua rodando no pacote.
const SO_NO_SITE = [
  // O e-mail se confirma no navegador: o app não pede código nem tem a página do link. O que ele
  // faz está em `roteiro/casca.spec.ts`.
  /o aviso envia o código e mostra a confirmação/,
  /o link retira o segredo do endereço e espera confirmação explícita/,
  /conta separada com troca pendente oferece o código e reenvio/,
  /link de confirmação substituído usa o novo fragmento e o retira do endereço/,
  // A recuperação da conta é uma página pública do site.
  /recuperação substitui o fragmento antes de iniciar outra conta/,
  // O diagnóstico armazenado se lê no banco do serviço, e o pacote não tem banco.
  /os marcadores das telas registradas ficam fora do diagnóstico armazenado/,
  // Para baixar os dados, o app só manda abrir os Ajustes no navegador.
  /pede a cópia com teclado e mostra o prazo e as partes numeradas/,
  /explica quando o armazenamento da exportação está indisponível/,
  /mostra falha da preparação e permite pedir outra cópia/,
  /explica que a sessão atual não permite abrir a cópia/,
  /explica a falta de conexão e oferece nova tentativa/,
  /aguarda o fuso da conta para mostrar o prazo/,
  /a cópia fica pronta mesmo depois de mais de um minuto/,
  /pausa as consultas com a aba escondida e relê quando ela volta/,
];
const FORA_DO_PACOTE = [...SO_NA_MEMORIA, ...SO_NO_SITE];

export default defineConfig<OpcoesDoRoteiro>({
  testDir: "../web/roteiro",
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  outputDir: "../../test-results/roteiro-mac",
  use: {
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    viewport: TELA,
    baseURL: PACOTE,
    casca: "memoria",
  },
  projects: [
    { name: "mac-chromium", grepInvert: FORA_DO_PACOTE },
    // O motor do Safari é o que desenha a janela do app.
    {
      name: "mac-webkit",
      grepInvert: FORA_DO_PACOTE,
      use: { ...devices["Desktop Safari"], viewport: TELA },
    },
    // A reentrada, a leitura sem internet e a entrada se provam nos dois motores: as fotos saem
    // do Chromium.
    {
      name: "mac-casca-chromium",
      testDir: "./roteiro",
      grep: /entrar de novo|lê a cópia|estado sem conta|cores da assinatura/,
      use: { viewport: TELA },
    },
    {
      name: "mac-casca",
      testDir: "./roteiro",
      use: { ...devices["Desktop Safari"], viewport: TELA },
    },
  ],
  // Porta desta cópia. Ocupada, o Playwright recusa, e o Vite não troca de porta calado.
  webServer: {
    command: `pnpm exec vite preview --config vite.roteiro.config.ts --host 127.0.0.1 --port ${roteiroMac} --strictPort`,
    url: PACOTE,
    reuseExistingServer: false,
  },
});
