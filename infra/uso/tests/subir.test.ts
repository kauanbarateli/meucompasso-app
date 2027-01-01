/**
 * Sobe, para, sobe de novo e atualiza, com o dado no lugar, e uma conta vencida é apagada pelo
 * agendador do ambiente. Depois, a passagem de um banco sem senha para um com senha, partindo da
 * versão que não a tinha. No projeto e nas portas de prova (`USO_PROVA`), nunca nos de quem usa.
 * Compila e usa Docker: só no GitHub. Os dois casos dividem portas e projeto, por isso ficam no
 * mesmo arquivo, um depois do outro.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { conectar } from "../../banco/local.ts";
import { alvo } from "../regras.ts";
import { ESCREVER_INTEIRO, senhaDe } from "../senha.ts";

const COMANDOS = fileURLToPath(new URL("../comandos.ts", import.meta.url));
const pasta = mkdtempSync(join(tmpdir(), "uso-completo-"));
const PROVA = { USO_PROVA: "1", USO_PASTA: pasta };
const rodar = (acao: string) =>
  spawnSync(process.execPath, [COMANDOS, acao], {
    env: { ...process.env, ...PROVA },
    encoding: "utf8",
  });

async function consultar(texto: string) {
  const conexao = await conectar({
    host: "127.0.0.1",
    porta: alvo(PROVA).portaDoBanco,
    usuario: "postgres",
    senha: senhaDe(pasta, "postgres"),
    banco: "app",
  });
  try {
    return (await conexao.query(texto)).rows;
  } finally {
    await conexao.end();
  }
}

describe.skipIf(!(process.env.CI && process.env.USO_TESTE_COMPLETO))("subir de novo", () => {
  afterAll(() => void rodar("parar"));

  it("guarda o que foi escrito ao parar, subir e atualizar, e apaga a conta vencida", async () => {
    expect(rodar("subir").stderr).toBe("");
    // Criada com o papel das migrações, como as outras: a cópia de segurança instala a captura
    // em toda tabela, e só a dona dela pode.
    await consultar(
      "SET ROLE app_migrator; CREATE TABLE marca (texto text PRIMARY KEY); INSERT INTO marca VALUES ('fica')",
    );
    expect(rodar("parar").status).toBe(0);

    expect(rodar("subir").status).toBe(0);
    expect(await consultar("SELECT texto FROM marca")).toEqual([{ texto: "fica" }]);

    // Compila ao lado, copia, migra e troca: o que estava escrito continua.
    const atualizado = rodar("atualizar");
    expect(atualizado.status, atualizado.stderr).toBe(0);
    expect(atualizado.stdout).toContain("Cópia guardada em");
    expect(await consultar("SELECT texto FROM marca")).toEqual([{ texto: "fica" }]);

    // Código mais velho que o banco: recusa antes de compilar, com o serviço como estava.
    await consultar(
      "INSERT INTO migrations.applied (name, checksum) VALUES ('999999999999_de_depois.sql', 'x')",
    );
    const antiga = rodar("atualizar");
    expect(antiga.status).not.toBe(0);
    expect(antiga.stderr).toContain("999999999999_de_depois.sql");
    expect(antiga.stdout).not.toContain("Compilando");
    expect(rodar("situacao").stdout).toContain("Serviço no ar");
    await consultar("DELETE FROM migrations.applied WHERE name = '999999999999_de_depois.sql'");

    // Conta com o prazo da exclusão vencido: quem apaga é o agendador, na visita ao subir.
    const titular = randomUUID();
    await consultar(
      `SET session_replication_role = replica;
       INSERT INTO identity."user" (id, name, email, "emailVerified")
       VALUES ('${titular}', 'Conta Sintética', 'sai@exemplo.invalid', true);
       INSERT INTO accounts
         (owner_id, timezone, created_at, deletion_requested_at, deletion_due_at)
       VALUES ('${titular}', 'America/Sao_Paulo', now() - interval '9 days',
               now() - interval '8 days', now() - interval '1 day')`,
    );
    expect(rodar("parar").status).toBe(0);
    expect(rodar("subir").status).toBe(0);
    await expect
      .poll(() => consultar(`SELECT 1 FROM accounts WHERE owner_id = '${titular}'`), {
        timeout: 120_000,
        interval: 2_000,
      })
      .toEqual([]);
    expect(await consultar(`SELECT 1 FROM identity."user" WHERE id = '${titular}'`)).toEqual([]);
    expect(readFileSync(join(pasta, "exclusoes", "exclusoes.jsonl"), "utf8")).toContain(titular);
  }, 1_800_000);
});

/** A fotografia publicada da última versão sem senha: o mesmo ambiente e o mesmo banco. */
const COMMIT_DE_ANTES = "6b5fdd2f82c4635b88b5c0a170d6a883e5de31a8";
const RAIZ = fileURLToPath(new URL("../../../", import.meta.url));
const ORIGEM = "http://localhost:3247";
const BANCO = "uso-prova-banco-1";
const PAPEIS = ["postgres", "app_migrator", "app_service"];
const CONTA = { email: "sintetica@exemplo.invalid", senha: "Senha-sintetica-1234" };

/** Sem prender o laço de eventos: é ele que vigia a porta enquanto o comando roda. */
const executar = (
  programa: string,
  argumentos: string[],
  { cwd = RAIZ, env = process.env, entrada = "" } = {},
) =>
  new Promise<{ status: number | null; saida: string }>((fim) => {
    const filho = spawn(programa, argumentos, { cwd, env });
    let saida = "";
    filho.stdout.on("data", (parte) => {
      saida += parte;
    });
    filho.stderr.on("data", (parte) => {
      saida += parte;
    });
    filho.on("close", (status) => fim({ status, saida }));
    filho.stdin.on("error", () => {});
    filho.stdin.end(entrada);
  });

const certo = async (...pedido: Parameters<typeof executar>) => {
  const { status, saida } = await executar(...pedido);
  expect(status, saida.slice(-600)).toBe(0);
  return saida;
};

const pedir = (caminho: string, corpo?: object, cabecalhos: Record<string, string> = {}) =>
  fetch(`${ORIGEM}${caminho}`, {
    method: corpo ? "POST" : "GET",
    redirect: "manual",
    headers: {
      connection: "close",
      origin: ORIGEM,
      "content-type": "application/json",
      ...cabecalhos,
    },
    body: corpo ? JSON.stringify(corpo) : null,
    signal: AbortSignal.timeout(30_000),
  });

/** A tela de entrar abre, a conta entra e, com a sessão, o aplicativo abre. */
async function abreComAConta(quando: string) {
  expect((await pedir("/entrar")).status, quando).toBe(200);
  const entrada = await pedir("/api/entrar", CONTA);
  expect(entrada.status, quando).toBe(200);
  const cookie = entrada.headers
    .getSetCookie()
    .map((um) => um.split(";")[0])
    .join("; ");
  let caminho = "/";
  let resposta = await pedir(caminho, undefined, { cookie });
  for (let salto = 0; salto < 5 && resposta.headers.get("location"); salto += 1) {
    caminho = new URL(resposta.headers.get("location") as string, ORIGEM).pathname;
    resposta = await pedir(caminho, undefined, { cookie });
  }
  expect(resposta.status, `${quando}: ${caminho}`).toBe(200);
  expect(caminho.startsWith("/entrar"), `${quando}: ${caminho}`).toBe(false);
}

describe.skipIf(!(process.env.CI && process.env.USO_TESTE_COMPLETO))(
  "senha num banco que já existia",
  () => {
    const dados = mkdtempSync(join(tmpdir(), "uso-senha-banco-"));
    const codigo = mkdtempSync(join(tmpdir(), "uso-senha-codigo-"));
    const env = { ...process.env, USO_PROVA: "1", USO_PASTA: dados };
    const porta = alvo(env).portaDoBanco;
    const comando = (acao: string) =>
      executar(process.execPath, [join(codigo, "infra/uso/comandos.ts"), acao], {
        cwd: codigo,
        env,
      });
    const uso = async (acao: string) => {
      const { status, saida } = await comando(acao);
      expect(status, saida.slice(-600)).toBe(0);
      return saida;
    };
    const git = (...argumentos: string[]) => certo("git", argumentos, { cwd: codigo });
    const instalar = () => certo("pnpm", ["install", "--frozen-lockfile"], { cwd: codigo, env });
    const noBanco = (argumentos: string[], entrada = "") =>
      executar("docker", ["exec", "-i", "-u", "postgres", BANCO, ...argumentos], { entrada });
    const sql = async (texto: string) =>
      (
        await certo("docker", [
          ...["exec", "-u", "postgres", BANCO, "psql", "-U", "postgres"],
          ...["-d", "app", "-At", "-c", texto],
        ])
      ).trim();
    const contas = () =>
      sql('SELECT (SELECT count(*) FROM identity."user"), (SELECT count(*) FROM public.accounts)');
    const hba = async () => (await noBanco(["sh", "-c", 'cat "$PGDATA/pg_hba.conf"'])).saida;
    /** `entrou`, ou o código com que o banco recusou. */
    const entra = async (usuario: string, senha: string) => {
      try {
        const conexao = await conectar({
          host: "127.0.0.1",
          porta,
          usuario,
          senha,
          banco: "app",
        });
        await conexao.end();
        return "entrou";
      } catch (erro) {
        return (erro as { code?: string }).code ?? "recusado";
      }
    };
    async function exigeSenha(quando: string) {
      for (const papel of PAPEIS) {
        expect(await entra(papel, ""), `${quando}: ${papel} sem senha`).not.toBe("entrou");
        expect(await entra(papel, "errada"), `${quando}: ${papel} com errada`).toBe("28P01");
        expect(await entra(papel, senhaDe(dados, papel)), `${quando}: ${papel}`).toBe("entrou");
      }
    }
    async function bancoPronto() {
      await expect
        .poll(
          async () =>
            (
              await executar("docker", [
                ...["exec", BANCO, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"],
              ])
            ).status,
          { timeout: 60_000, interval: 500 },
        )
        .toBe(0);
    }

    // O banco do caso de cima é desta prova, numa máquina descartável: este começa do nada.
    const limpar = async () => {
      await executar("docker", ["rm", "--force", BANCO]);
      await executar("docker", ["volume", "rm", "uso-prova_dados"]);
    };

    afterAll(async () => {
      await comando("parar");
      await limpar();
    }, 300_000);

    it("converte sem perder a conta, pede senha, e um pg_hba pela metade não entra", async () => {
      await limpar();
      const restou = await certo("docker", [
        "volume",
        "ls",
        "--quiet",
        "--filter",
        "name=uso-prova",
      ]);
      expect(restou.trim(), "o volume do caso de cima saiu").toBe("");
      await git("init", "-q");
      const origem = `https://github.com/${process.env.GITHUB_REPOSITORY}.git`;
      await git("fetch", "-q", "--depth=1", origem, COMMIT_DE_ANTES);
      await git("checkout", "-q", "FETCH_HEAD");
      await instalar();
      await uso("subir");
      let cadastro = 0;
      for (const versao of [1, 2, 3]) {
        const resposta = await pedir("/api/conta", {
          nome: "Conta Sintética",
          ...CONTA,
          aceite: { termos: versao, privacidade: versao },
          fuso: "America/Sao_Paulo",
        });
        cadastro = resposta.status;
        if (resposta.ok) break;
      }
      expect(cadastro).toBeLessThan(300);
      expect(await entra("postgres", "errada"), "antes: entra sem senha").toBe("entrou");
      await abreComAConta("antes");
      const antes = await contas();

      // O código novo entra por cima, como na atualização de verdade, com o antigo no ar.
      await git("fetch", "-q", "--depth=1", `file://${RAIZ}`, "HEAD");
      await git("checkout", "-q", "FETCH_HEAD");
      await instalar();
      let primeiraFalta = 0;
      let volta = 0;
      let fora = false;
      let acabou = false;
      const vigia = (async () => {
        while (!acabou) {
          const no = await pedir("/entrar").then(
            (resposta) => resposta.status === 200,
            () => false,
          );
          if (!no) {
            primeiraFalta ||= Date.now();
            fora = true;
          } else if (fora) {
            volta = Date.now();
            fora = false;
          }
          await new Promise((pronto) => setTimeout(pronto, 200));
        }
      })();
      const atualizado = await uso("atualizar").finally(() => {
        acabou = true;
      });
      await vigia;
      // O comando só termina com o serviço respondendo: faltando a volta, ela é agora.
      if (fora) volta = Date.now();
      expect(atualizado).toContain("O banco pede senha");
      expect(primeiraFalta, "a porta nunca parou de responder").toBeGreaterThan(0);
      const segundos = ((volta - primeiraFalta) / 1000).toFixed(1);
      const frase = `Fora do ar durante a atualização com a conversão: ${segundos} s (máquina do GitHub).`;
      if (process.env.GITHUB_STEP_SUMMARY) {
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${frase}\n`);
      }
      if (process.env.RUNNER_TEMP) {
        writeFileSync(join(process.env.RUNNER_TEMP, "tempo-fora.txt"), frase);
      }
      // Teto folgado: passar daqui é o comando parado em alguma espera, e o número sai na falha.
      expect(Number(segundos), frase).toBeLessThan(120);

      expect(await contas(), "a conta continua lá").toBe(antes);
      await exigeSenha("depois de atualizar");
      await abreComAConta("depois de atualizar");

      await uso("parar");
      await uso("subir");
      expect(await contas(), "depois de parar e subir").toBe(antes);
      await exigeSenha("depois de parar e subir");
      await abreComAConta("depois de parar e subir");
      expect(await uso("situacao")).toContain("Senha do banco: ligada.");

      // O `pg_hba.conf` que chega pela metade, ou vazio, pelo mesmo comando que o troca.
      await uso("parar");
      await certo("docker", ["start", BANCO]);
      await bancoPronto();
      const inteiro = await hba();
      const caminho = await sql("SHOW hba_file");
      for (const chegou of [inteiro.slice(0, Math.floor(inteiro.length / 2)), ""]) {
        const troca = ["sh", "-c", ESCREVER_INTEIRO, "sh", caminho];
        const { status } = await noBanco([...troca, String(Buffer.byteLength(inteiro))], chegou);
        expect(status).not.toBe(0);
        expect(await hba()).toBe(inteiro);
      }
      await certo("docker", ["restart", BANCO]);
      await bancoPronto();
      expect(await hba()).toBe(inteiro);
      await exigeSenha("depois de reiniciar");
      await uso("subir");
      await abreComAConta("depois de reiniciar");
    }, 1_800_000);
  },
);
