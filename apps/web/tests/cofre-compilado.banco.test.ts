import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { aceitar } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { chromium, type Page, expect as tela } from "@playwright/test";
import { expect, it } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

async function portaLivre() {
  const reserva = createServer().listen(0, "127.0.0.1");
  await once(reserva, "listening");
  const endereco = reserva.address();
  if (!endereco || typeof endereco === "string") throw new Error("Porta local indisponível.");
  await new Promise<void>((pronto) => reserva.close(() => pronto()));
  return endereco.port;
}

async function noNext(
  pasta: string,
  ambiente: Ambiente,
  dentro: Pessoa,
  provar: (origem: string) => Promise<void>,
) {
  const porta = await portaLivre();
  const origem = `http://127.0.0.1:${porta}`;
  const banco = ambiente.configuracao("app_service");
  const app = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(porta)],
    {
      cwd: pasta,
      env: {
        ...process.env,
        NEXT_TELEMETRY_DISABLED: "1",
        BANCO_SERVICO_URL: `postgresql://${banco.user}@${banco.host}:${banco.port}/${banco.database}`,
        APP_ORIGEM: origem,
        SESSAO_SEGREDO: ambiente.fontes.chave,
        RECIBO_CHAVE: ambiente.fontes.chave,
        COFRE_CONTAS_DE_TESTE: dentro.titular,
      },
      stdio: ["ignore", "ignore", "inherit"],
    },
  );
  const saiu = once(app, "exit");
  try {
    for (let vez = 0; ; vez++) {
      if ((await fetch(`${origem}/entrar`).catch(() => null))?.ok) break;
      if (app.exitCode !== null || vez >= 100) throw new Error("O Next compilado não abriu.");
      await new Promise((pronto) => setTimeout(pronto, 100));
    }
    await provar(origem);
  } finally {
    app.kill();
    await saiu;
  }
}

async function fotografia(origem: string, caminho: string, headers: Record<string, string>) {
  const resposta = await fetch(origem + caminho, { headers, redirect: "manual" });
  const cabecalhos = Object.fromEntries(resposta.headers);
  // O valor da hora de transporte varia entre duas leituras idênticas.
  if (cabecalhos.date && !Number.isNaN(Date.parse(cabecalhos.date))) cabecalhos.date = "<data>";
  const bruto = await resposta.text();
  const nonce = /'nonce-([^']+)'/.exec(cabecalhos["content-security-policy"] ?? "")?.[1];
  if (nonce) {
    for (const [nome, valor] of Object.entries(cabecalhos)) {
      cabecalhos[nome] = valor.replaceAll(nonce, "<nonce>");
    }
  }
  const segmento = caminho.slice(1);
  const corpo = (nonce ? bruto.replaceAll(nonce, "<nonce>") : bruto)
    .replaceAll(caminho, "/_____")
    .replaceAll(JSON.stringify(segmento), '"_____"')
    .replaceAll(JSON.stringify(JSON.stringify(segmento)).slice(1, -1), '\\"_____\\"');
  return { status: resposta.status, cabecalhos, corpo, bruto };
}

async function usarSessaoSintetica(pagina: Page, origem: string, pessoa: Pessoa) {
  const [par] = pessoa.cookie.split(";");
  if (!par?.includes("=")) throw new Error("Cookie sintético inválido.");
  const separador = par.indexOf("=");
  await pagina
    .context()
    .addCookies([{ name: par.slice(0, separador), value: par.slice(separador + 1), url: origem }]);
}

async function provarTrabalhador(origem: string, dentro: Pessoa) {
  const navegador = await chromium.launch();
  try {
    const pagina = await navegador.newPage();
    await usarSessaoSintetica(pagina, origem, dentro);
    const paginaDoCofre = await pagina.goto(`${origem}/cofre`);
    const politica = paginaDoCofre?.headers()["content-security-policy"] ?? "";
    expect(paginaDoCofre?.status()).toBe(200);
    expect(politica).toContain("'wasm-unsafe-eval'");
    expect(politica).toMatch(/'nonce-[^']+'/);
    await pagina.getByRole("button", { name: "Configurar Cofre" }).first().click();
    await pagina
      .getByLabel("Senha do Cofre", { exact: true })
      .fill("Frase do ensaio em produção ☆ 27");
    await pagina.getByRole("checkbox", { name: /ninguém recupera/ }).check();
    const [trabalhador] = await Promise.all([
      pagina.waitForEvent("worker"),
      pagina.getByRole("button", { name: "Gerar chave" }).click(),
    ]);
    const url = new URL(trabalhador.url());
    expect(url.origin).toBe(origem);
    const asset = await fetch(url, { redirect: "manual" });
    const publico = asset.headers.get("content-security-policy");
    console.log(
      `Cofre compilado: trabalhador sem sessão HTTP ${asset.status}, CSP ${publico ?? "ausente"}.`,
    );
    await tela(pagina.getByLabel("Chave de recuperação")).toBeVisible({ timeout: 20_000 });
  } finally {
    await navegador.close();
  }
}

it.skipIf(!process.env.COFRE_NEXT_ANTES || !process.env.COFRE_NEXT_DEPOIS)(
  "compara status, cabeçalhos e corpo do Cofre com dois endereços ausentes no Next compilado",
  { timeout: 60_000 },
  async () => {
    const ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
    try {
      ambiente.relogio.avancar(Date.now() - Date.parse(ambiente.relogio.agora()));
      const [fora, dentro] = await Promise.all([ambiente.pessoa(), ambiente.pessoa()]);
      await Promise.all(
        [fora, dentro].map((p) => aceitar(ambiente.banco, p.titular, textosAtuais())),
      );
      for (const fase of ["ANTES", "DEPOIS"] as const) {
        const pasta = process.env[`COFRE_NEXT_${fase}`];
        if (!pasta) throw new Error("Informe as duas compilações de comparação.");
        await noNext(pasta, ambiente, dentro, async (origem) => {
          const casos = [
            ["sem sessão", {}],
            ["fora da lista", { cookie: fora.cookie }],
            ["cookie falso", { cookie: `${fora.cookie.split("=")[0]}=falso.falso` }],
          ] as const;
          for (const [nome, cabecalhos] of casos) {
            for (const formato of ["html", "rsc"]) {
              const headers = formato === "rsc" ? { ...cabecalhos, RSC: "1" } : cabecalhos;
              const [cofre, ausente, outro] = await Promise.all([
                fotografia(origem, "/cofre", headers),
                fotografia(origem, "/abcde", headers),
                fotografia(origem, "/pqxyz", headers),
              ]);
              const { bruto, ...resposta } = cofre;
              const { bruto: textoAusente, ...controle } = ausente;
              const { bruto: textoOutro, ...segundoControle } = outro;
              const difere = Object.keys({ ...resposta.cabecalhos, ...controle.cabecalhos }).filter(
                (nome) => resposta.cabecalhos[nome] !== controle.cabecalhos[nome],
              );
              expect(controle).toEqual(segundoControle);
              console.log(
                `${fase} ${nome} ${formato}: HTTP ${cofre.status}/${ausente.status}, cabeçalhos ${difere.join(",") || "iguais"}, corpo ${resposta.corpo === controle.corpo ? "igual" : "diferente"}, nome no controle ${/cofre/i.test(textoAusente + textoOutro)}, bytes ${Buffer.byteLength(bruto)}/${Buffer.byteLength(textoAusente)}.`,
              );
              if (fase === "DEPOIS") {
                expect(resposta).toEqual(controle);
                expect(cofre.status).toBe(404);
                expect(resposta.cabecalhos["x-middleware-rewrite"]).toBeUndefined();
                expect(resposta.cabecalhos["content-security-policy"]).toContain(
                  "'strict-dynamic'",
                );
                expect(resposta.cabecalhos["content-security-policy"]).not.toContain(
                  "'wasm-unsafe-eval'",
                );
                expect(textoAusente + textoOutro).not.toMatch(/cofre/i);
              }
            }
          }
          if (fase === "DEPOIS") await provarTrabalhador(origem, dentro);
        });
      }
    } finally {
      await ambiente.fechar();
    }
  },
);

it.skipIf(!process.env.COFRE_NEXT_DEPOIS)(
  "abre documentos inteiros no menu do Cofre, ao voltar, avançar e recarregar",
  { timeout: 30_000 },
  async () => {
    const pasta = process.env.COFRE_NEXT_DEPOIS;
    if (!pasta) throw new Error("Informe a pasta da web compilada.");
    const ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
    try {
      ambiente.relogio.avancar(Date.now() - Date.parse(ambiente.relogio.agora()));
      const dentro = await ambiente.pessoa();
      await aceitar(ambiente.banco, dentro.titular, textosAtuais());
      await noNext(pasta, ambiente, dentro, async (origem) => {
        const navegador = await chromium.launch();
        try {
          const pagina = await navegador.newPage();
          await usarSessaoSintetica(pagina, origem, dentro);
          await pagina.addInitScript(() => {
            document.addEventListener(
              "DOMContentLoaded",
              () => {
                document.documentElement.dataset.documentoDeEnsaio = crypto.randomUUID();
              },
              { once: true },
            );
          });
          let anterior: string | null = null;
          async function conferir(caminho: "/cofre" | "/tarefas") {
            const cofre = caminho === "/cofre";
            await tela(pagina).toHaveURL(origem + caminho);
            await tela(
              pagina.getByRole("heading", {
                name: cofre ? "Cofre bloqueado" : "Tarefas",
                exact: true,
              }),
            ).toBeVisible();
            const novo = await pagina.locator("html").getAttribute("data-documento-de-ensaio");
            expect(novo).toMatch(/^[a-f0-9-]{36}$/i);
            // Voltar e avançar podem restaurar um documento que o navegador preservou.
            expect(novo).not.toBe(anterior);
            anterior = novo;
            const nonce = await pagina.evaluate(
              () => document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce ?? "",
            );
            if (cofre) expect(nonce).toHaveLength(24);
            else expect(nonce).toBeTruthy();
          }

          await pagina.goto(`${origem}/tarefas`);
          await conferir("/tarefas");
          await pagina
            .getByRole("navigation", { name: "Navegação principal" })
            .getByRole("link", { name: "Cofre", exact: true })
            .click();
          await conferir("/cofre");
          await pagina.goBack();
          await conferir("/tarefas");
          await pagina.goForward();
          await conferir("/cofre");
          await pagina.reload();
          await conferir("/cofre");
        } finally {
          await navegador.close();
        }
      });
    } finally {
      await ambiente.fechar();
    }
  },
);
