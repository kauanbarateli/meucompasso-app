/**
 * A instalação de verdade, com Docker e compilação, em pastas temporárias e portas próprias:
 * instalar, abrir depois de "reiniciar", instalar de novo, os `banco:*` do repositório, falha
 * no meio e remover. É trabalho pesado, e por isso só roda quando pedido. Em etapas, para cada
 * uma caber em uma chamada da fila: o estado fica no disco, e a última remove tudo.
 *
 *   ENSAIO_DA_INSTALACAO=1 pnpm vitest run --project unidade \
 *     apps/mac/tests/instalacao-real -t "etapa 1:"
 */
// @vitest-environment node
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import identidade from "../identidade.json" with { type: "json" };
import { exigirPastaDeEnsaio, pastaDoEnsaio } from "./lugar.ts";

const RAIZ = fileURLToPath(new URL("../../../", import.meta.url));
const ARQUIVO = `${identidade.arquivo}-teste`;
const TITULO = "Tarefa criada antes de atualizar";
const PRAZO = 600_000;

describe.skipIf(!process.env.ENSAIO_DA_INSTALACAO)("instalação de verdade", () => {
  let pasta: string;
  let falhando: string;

  /** Um lugar para instalar: destino, dados e portas próprios, sempre em pasta temporária. */
  const lugar = (nome: string, porta: number) => {
    const destino = exigirPastaDeEnsaio(join(pasta, nome, "Aplicativos"));
    const dados = exigirPastaDeEnsaio(join(pasta, nome, "dados"));
    return {
      destino,
      dados,
      app: join(destino, `${ARQUIVO}.app`),
      porta,
      env: {
        DESTINO: destino,
        DADOS: dados,
        PORTA: String(porta),
        PORTA_DO_BANCO: String(porta + 1),
      },
    };
  };
  let um: ReturnType<typeof lugar>;
  let dois: ReturnType<typeof lugar>;

  const ambiente = () => {
    const { BANCO_PROJETO: _, BANCO_PORTA: __, ...resto } = process.env;
    return resto;
  };

  function rodar(
    script: string,
    env: Record<string, string>,
    antesNoPath?: string,
    ...argumentos: string[]
  ) {
    const saida = spawnSync("/bin/bash", [join(RAIZ, "apps/mac/scripts", script), ...argumentos], {
      encoding: "utf8",
      timeout: PRAZO,
      env: {
        ...ambiente(),
        ...env,
        PATH: antesNoPath ? `${antesNoPath}:${process.env.PATH}` : process.env.PATH,
      },
    });
    return { status: saida.status, tudo: `${saida.stdout}\n${saida.stderr}` };
  }

  function certo(script: string, env: Record<string, string>, antesNoPath?: string) {
    const saida = rodar(script, env, antesNoPath);
    expect(saida.status, saida.tudo.slice(-4000)).toBe(0);
    return saida.tudo;
  }

  /** Apagar de verdade: os ensaios não têm terminal para responder. */
  function apagar(onde: { env: Record<string, string> }) {
    const saida = rodar("remover.sh", onde.env, undefined, "--apagar-dados", "--sem-perguntar");
    expect(saida.status, saida.tudo).toBe(0);
  }

  const lerPlist = (arquivo: string, chave: string) =>
    execFileSync("/usr/bin/plutil", ["-extract", chave, "raw", "-o", "-", arquivo], {
      encoding: "utf8",
    }).trim();
  const recibo = (chave: string, onde = um) => lerPlist(join(onde.dados, "recibo.plist"), chave);
  const identificadorDe = (onde = um) =>
    lerPlist(join(onde.app, "Contents/Info.plist"), "CFBundleIdentifier");
  /** A pasta de dados do app e desde quando existe, ditas por ele mesmo. */
  const dadosDoApp = (onde = um) =>
    execFileSync(join(onde.app, "Contents/MacOS", ARQUIVO), ["--mostrar-dados"], {
      encoding: "utf8",
    });
  const valorNoApp = () => readFileSync(join(um.app, "Contents/Resources/recibo"), "utf8");

  const docker = (...argumentos: string[]) =>
    execFileSync("docker", argumentos, { encoding: "utf8" }).trim();
  const doTeste = () => ({
    conteineres: docker("ps", "-a", "--format", "{{.Names}}")
      .split("\n")
      .filter((nome) => nome.startsWith("app-de-teste-"))
      .sort(),
    volumes: docker("volume", "ls", "--format", "{{.Name}}")
      .split("\n")
      .filter((nome) => nome.startsWith("app-de-teste-"))
      .sort(),
  });
  const sessoes = (onde = um) =>
    Number(
      docker(
        "exec",
        `${recibo("projeto", onde)}-banco-1`,
        "psql",
        "-U",
        "postgres",
        "-d",
        "app",
        "-tAc",
        "SELECT count(*) FROM identity.session",
      ),
    );

  const origemDe = (onde = um) => `http://127.0.0.1:${onde.porta}`;
  const versoes = { "x-app-version": identidade.versao, "x-app-contract": "1" };

  async function entrar(onde = um) {
    const origem = origemDe(onde);
    const resposta = await fetch(`${origem}/api/entrar`, {
      method: "POST",
      headers: { ...versoes, origin: origem, "content-type": "application/json" },
      body: JSON.stringify({ email: "a@exemplo.invalid", senha: "senha-sintetica-local" }),
    });
    const corpo = (await resposta.json()) as { data: { conta: string } };
    const cookie = resposta.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    return { ...versoes, origin: origem, cookie, "x-app-account": corpo.data.conta };
  }

  async function tarefas(onde = um) {
    // O serviço pode ter sido reiniciado: a conexão guardada da vez anterior cai na primeira.
    const cabecalhos = await entrar(onde).catch(() => entrar(onde));
    const resposta = await fetch(`${origemDe(onde)}/api/v1/consultas/tarefasDeHoje`, {
      headers: cabecalhos,
    });
    return JSON.stringify(await resposta.json());
  }

  async function criarTarefa(onde = um) {
    const cabecalhos = await entrar(onde);
    const resposta = await fetch(`${origemDe(onde)}/api/v1/comandos`, {
      method: "POST",
      headers: { ...cabecalhos, "content-type": "application/json" },
      body: JSON.stringify({
        contract: "sync/v1",
        command: "criarTarefa",
        operation_id: "01980000-0000-7000-8000-00000000a001",
        entity_id: "01970000-0000-7000-8000-00000000a001",
        observed_version: null,
        after: null,
        changes: {
          title: { next: TITULO },
          description: { next: "" },
          due_on: { next: new Date().toISOString().slice(0, 10) },
        },
        created_at: new Date().toISOString(),
      }),
    });
    const texto = await resposta.text();
    // O serviço responde 200 também quando recusa: quem diz é o recibo.
    expect([resposta.status, JSON.parse(texto).receipt?.result], texto).toEqual([200, "applied"]);
  }

  const processosDoApp = (onde = um) =>
    spawnSync("/usr/bin/pgrep", ["-f", `${onde.app}/Contents/MacOS/`], { encoding: "utf8" })
      .stdout.split("\n")
      .filter(Boolean)
      .map(Number);

  async function fecharApp(onde = um) {
    for (const pid of processosDoApp(onde)) process.kill(pid);
    await vi.waitFor(() => expect(processosDoApp(onde)).toEqual([]), { timeout: 10_000 });
  }

  /** Comandos de mentira, na frente dos de verdade, para uma execução só. */
  function deMentira(nome: string, corpo: string) {
    mkdirSync(falhando, { recursive: true });
    writeFileSync(join(falhando, nome), `#!/bin/sh\n${corpo}\n`);
    chmodSync(join(falhando, nome), 0o755);
  }
  /** O último passo falha: a troca do app, com banco, serviço e app já criados. */
  const falharNaTroca = () =>
    deMentira(
      "mv",
      'case "$1" in */.*.novo) echo "falha provocada" >&2; exit 1;; esac\nexec /bin/mv "$@"',
    );

  beforeAll(() => {
    pasta = pastaDoEnsaio("instalacao");
    falhando = join(pasta, "falhando");
    um = lugar("um", 3227);
    dois = lugar("dois", 3237);
  });

  it(
    "etapa 1: instala o app de teste, com identidade, recibo e banco próprios",
    async () => {
      certo("instalar.sh", um.env);

      const info = join(um.app, "Contents/Info.plist");
      // Fora do destino padrão, o identificador é daquele lugar.
      expect(lerPlist(info, "CFBundleIdentifier")).toMatch(/\.x[0-9a-f]{12}\.teste$/);
      expect(identificadorDe()).toBe(recibo("identificador"));
      expect(
        lerPlist(join(um.app, "Contents/Resources/pt-BR.lproj/InfoPlist.strings"), "CFBundleName"),
      ).toMatch(/ \(teste\)$/);
      expect(valorNoApp()).toBe(recibo("valor"));
      // O processo se apresenta só pelo título do Next: nada do ambiente vai junto.
      expect(
        execFileSync("/bin/ps", ["-o", "command=", "-p", recibo("processo")], {
          encoding: "utf8",
        }).trim(),
      ).toMatch(/^next-server \(v[\d.]+\)$/);
      expect(doTeste().volumes).toContain(`${recibo("projeto")}_dados`);
      await criarTarefa();
      expect(await tarefas()).toContain(TITULO);
    },
    PRAZO,
  );

  it(
    "etapa 2: depois de reiniciar, a situação diz o que parou e um comando liga e abre o app",
    async () => {
      const antes = sessoes();
      process.kill(Number(recibo("processo")));
      docker("stop", `${recibo("projeto")}-banco-1`);
      const parado = certo("situacao.sh", um.env);
      expect(parado).toContain("Serviço: parado");
      expect(parado).toContain("Banco: parado");

      certo("abrir.sh", um.env);

      // O app abriu e entrou no serviço: ninguém mais abre sessão enquanto se espera.
      await vi.waitFor(() => expect(processosDoApp()).toHaveLength(1), { timeout: 15_000 });
      await vi.waitFor(() => expect(sessoes()).toBeGreaterThan(antes), { timeout: 15_000 });
      expect(certo("situacao.sh", um.env)).toContain("Serviço: no ar");
      expect(await tarefas()).toContain(TITULO);
      await fecharApp();
    },
    PRAZO,
  );

  it(
    "etapa 3: instalar de novo por cima mantém as tarefas",
    async () => {
      const valor = recibo("valor");

      certo("instalar.sh", um.env);

      expect(recibo("valor")).toBe(valor);
      expect(valorNoApp()).toBe(valor);
      expect(await tarefas()).toContain(TITULO);
    },
    PRAZO,
  );

  it(
    "etapa 4: os banco:* do repositório não alcançam o banco do app",
    async () => {
      const pnpm = (comando: string, env: Record<string, string> = {}) =>
        spawnSync("pnpm", ["-s", comando], {
          cwd: RAIZ,
          encoding: "utf8",
          env: { ...ambiente(), ...env },
        });

      expect(pnpm("banco:recriar").status).toBe(0);
      expect(pnpm("banco:apagar").status).toBe(0);
      // Nem apontado de propósito: o contêiner não é daquela cópia.
      const apontado = pnpm("banco:apagar", { BANCO_PROJETO: recibo("projeto") });
      expect(apontado.status).not.toBe(0);
      expect(apontado.stderr).toContain("Recusado");

      expect(await tarefas()).toContain(TITULO);
    },
    PRAZO,
  );

  it(
    "etapa 5: falha no meio de uma atualização deixa o app anterior e as tarefas",
    async () => {
      const valor = recibo("valor");
      falharNaTroca();

      const saida = rodar("instalar.sh", um.env, falhando);

      expect(saida.status).not.toBe(0);
      expect(saida.tudo).toContain("A atualização falhou ao trocar o app");
      expect(saida.tudo).toContain("A versão anterior voltou ao ar.");
      expect(readFileSync(join(um.dados, "falha.log"), "utf8")).toContain("falha provocada");
      expect(valorNoApp()).toBe(valor);
      expect(readdirSync(um.destino)).toEqual([`${ARQUIVO}.app`]);
      // Sem rodar mais nada: o serviço anterior já está atendendo.
      expect(await tarefas()).toContain(TITULO);
    },
    PRAZO,
  );

  it(
    "etapa 6: sem o contêiner, o volume guarda as tarefas; remover conserva e instalar as traz",
    async () => {
      const volume = `${recibo("projeto")}_dados`;
      docker("rm", "--force", `${recibo("projeto")}-banco-1`);
      expect(certo("situacao.sh", um.env)).toContain("Banco: só o volume");

      deMentira("open", "exit 0");
      rmSync(join(falhando, "mv"), { force: true });
      certo("abrir.sh", um.env, falhando);
      expect(await tarefas()).toContain(TITULO);

      // Remover sem opção: sai o app e o serviço, e o volume fica.
      const valor = recibo("valor");
      const ficou = certo("remover.sh", um.env);
      expect(ficou).toContain(volume);
      expect(existsSync(um.app)).toBe(false);
      expect(doTeste().volumes).toContain(volume);
      await expect(fetch(`${origemDe()}/entrar`)).rejects.toThrow();

      certo("instalar.sh", um.env);
      expect(recibo("valor")).toBe(valor);
      expect(await tarefas()).toContain(TITULO);
    },
    PRAZO,
  );

  it(
    "etapa 7: falha no meio de uma instalação desfaz só o que ela criou",
    async () => {
      const antes = doTeste();
      falharNaTroca();

      const saida = rodar("instalar.sh", dois.env, falhando);

      expect(saida.status).not.toBe(0);
      expect(saida.tudo).toContain("foi desfeito");
      expect(readFileSync(join(dois.dados, "falha.log"), "utf8")).toContain("falha provocada");
      expect(doTeste()).toEqual(antes);
      expect(readdirSync(dois.dados)).toEqual(["falha.log"]);
      expect(readdirSync(dois.destino)).toEqual([]);
      await expect(fetch(`http://127.0.0.1:${dois.porta}/entrar`)).rejects.toThrow();
      // A primeira instalação segue inteira.
      expect(valorNoApp()).toBe(recibo("valor"));
      expect(await tarefas()).toContain(TITULO);
    },
    PRAZO,
  );

  it(
    "etapa 8: remover uma instalação apaga só o que é dela: a outra continua com sessão e dados",
    async () => {
      const projeto = recibo("projeto");
      certo("instalar.sh", dois.env);
      await criarTarefa(dois);
      expect(identificadorDe(dois)).not.toBe(identificadorDe(um));
      const antes = sessoes(dois);
      execFileSync("/usr/bin/open", [dois.app]);
      await vi.waitFor(() => expect(sessoes(dois)).toBeGreaterThan(antes), { timeout: 15_000 });
      const dadosDoOutro = dadosDoApp(dois);
      expect(dadosDoOutro).toContain(identificadorDe(dois));
      expect(dadosDoApp(um)).toContain(identificadorDe(um));

      // Sem terminal e sem a segunda opção, nada é apagado.
      const semResposta = rodar("remover.sh", um.env, undefined, "--apagar-dados");
      expect(semResposta.status).not.toBe(0);
      expect(existsSync(um.app)).toBe(true);
      apagar(um);

      expect(doTeste().conteineres.filter((nome) => nome.startsWith(projeto))).toEqual([]);
      expect(doTeste().volumes.filter((nome) => nome.startsWith(projeto))).toEqual([]);
      expect(existsSync(um.app)).toBe(false);
      expect(existsSync(um.dados)).toBe(false);
      // A outra: o mesmo app aberto, a mesma pasta de dados, a tarefa e o serviço.
      expect(processosDoApp(dois)).toHaveLength(1);
      expect(dadosDoApp(dois)).toBe(dadosDoOutro);
      expect(await tarefas(dois)).toContain(TITULO);

      await fecharApp(dois);
      // E sem o contêiner: com a opção, o volume sai junto.
      const volume = `${recibo("projeto", dois)}_dados`;
      docker("rm", "--force", `${recibo("projeto", dois)}-banco-1`);
      apagar(dois);
      expect(doTeste().volumes).not.toContain(volume);
      expect(existsSync(dois.app)).toBe(false);
    },
    PRAZO,
  );

  it(
    "etapa 9: limpa o que sobrou do ensaio",
    async () => {
      for (const onde of [um, dois]) {
        await fecharApp(onde);
        if (!existsSync(join(onde.dados, "recibo.plist"))) continue;
        const projeto = recibo("projeto", onde);
        apagar(onde);
        expect(doTeste().volumes).not.toContain(`${projeto}_dados`);
      }
      rmSync(pasta, { recursive: true, force: true });
    },
    PRAZO,
  );
});
