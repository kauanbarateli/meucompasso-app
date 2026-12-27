/** Travas de instalar e remover: recibo, identificador e o que remover apaga. Os ajudantes e o que é de mentira: `instalacao-de-mentira.ts`. */
// @vitest-environment node
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import identidade from "../identidade.json" with { type: "json" };
import {
  APP_DO_MAC,
  ARQUIVO,
  ambiente,
  apagarTudo,
  apagou,
  app,
  CENARIOS,
  chamadas,
  comTarefas,
  copia,
  copias,
  criarApp,
  criarRecibo,
  dados,
  destino,
  encerrarOsDeMentira,
  IDENTIFICADOR,
  identificadorInstalado,
  instalacaoDeMentira,
  instalada,
  migracaoNova,
  noAr,
  noRecibo,
  noTerminal,
  pasta,
  pedidosAoBanco,
  plist,
  pontosDeCorte,
  processoQualquer,
  recusa,
  retrato,
  rodar,
  script,
  semPortas,
  soOVolume,
  travas,
  vivo,
} from "./instalacao-de-mentira.ts";

travas(() => {
  it("há um arquivo de fronteiras para cada fatia de cada cenário da troca, e nenhum a mais", () => {
    const troca = join(APP_DO_MAC, "tests/troca");
    const rodadas = readdirSync(troca).map((nome) => {
      const chamada = readFileSync(join(troca, nome), "utf8").match(
        /fronteiraDaTroca\("(.+)", (\d+)\)/,
      );
      return `${chamada?.[1]} ${chamada?.[2]}`;
    });
    const esperadas = Object.entries(CENARIOS).flatMap(([cenario, [, , fatias]]) =>
      Array.from({ length: fatias }, (_, indice) => `${cenario} ${indice + 1}`),
    );

    expect(rodadas.sort()).toEqual(esperadas.sort());
  });
  it("a passagem dos pontos de corte encerrada pelo prazo não vira uma lista menor de pontos", () => {
    instalada();
    comTarefas();
    migracaoNova();

    // Curto de propósito: a máquina carregada fazia o mesmo com o prazo de verdade.
    expect(() => pontosDeCorte("TERM", "parar o serviço anterior", "3995", 300)).toThrow(/prazo/);
  });
  it("a limpeza do teste não encerra programa alheio que herdou o número de um serviço de mentira", async () => {
    const { filho, inicio } = processoQualquer();
    // O número é o dele; o início anotado é o de um serviço que já saiu.
    writeFileSync(join(pasta, "pids"), `${filho.pid}\n`);
    writeFileSync(join(pasta, "inicios"), `${filho.pid} Mon Jan  1 00:00:00 2024\n`);

    encerrarOsDeMentira(pasta);
    await new Promise((pronto) => setTimeout(pronto, 200));

    expect(vivo(filho)).toBe(true);

    writeFileSync(join(pasta, "inicios"), `${filho.pid} ${inicio}\n`);
    encerrarOsDeMentira(pasta);

    await vi.waitFor(() => expect(vivo(filho)).toBe(false));
  });

  it("remover sem nada instalado não apaga nada", () => {
    recusa("remover.sh", /Não há recibo de instalação/);
  });
  it.each(["instalar.sh", "abrir.sh", "remover.sh"])(
    "numa cópia sem as dependências, %s manda rodar pnpm install e não muda nada",
    (nome) => {
      instalada();
      const antes = retrato(pasta);
      rmSync(join(copia, "node_modules"), { recursive: true });

      const saida = rodar(nome, semPortas);

      expect(saida.status).not.toBe(0);
      expect(saida.stderr).toContain("pnpm install");
      expect(retrato(pasta)).toEqual(antes);
    },
  );

  it("a primeira instalação não pede pnpm install: o pnpm da compilação instala", () => {
    instalacaoDeMentira();
    rmSync(join(copia, "node_modules"), { recursive: true });

    expect(rodar("instalar.sh", semPortas).status).toBe(0);
  });

  it.each(["remover.sh", "instalar.sh"])("%s não mexe em app alheio com o mesmo nome", (script) => {
    criarApp("qualquer");

    recusa(script, /não foi instalado por este script/);
  });
  it.each(["remover.sh", "instalar.sh", "abrir.sh"])(
    "%s para com recibo de outro caminho",
    (script) => {
      criarApp("valor-certo");
      criarRecibo({ app: join(pasta, "Outro", `${ARQUIVO}.app`) });

      recusa(script, /O recibo é de outra instalação/);
    },
  );
  it.each(["remover.sh", "instalar.sh", "abrir.sh"])("%s para com o valor trocado", (script) => {
    criarApp("valor-de-outro");
    criarRecibo();

    recusa(script, /não bate com o recibo/);
  });
  it("remover.sh para quando o app do recibo sumiu", () => {
    criarRecibo();

    recusa("remover.sh", /não está lá/);
  });
  it.each([
    ["o comando", { comando: "node next start" }],
    ["o início", { inicio: "Mon Jan  1 00:00:00 2024" }],
  ])("não encerra processo que reusou o número: %s não confere", (_, diferente) => {
    const { filho, ...anotado } = processoQualquer();
    criarApp("valor-certo");
    criarRecibo({ ...anotado, ...diferente });

    const saida = rodar("remover.sh");

    expect(saida.status, saida.stderr).toBe(0);
    expect(saida.stdout).toContain("já não é o serviço");
    expect(vivo(filho)).toBe(true);
  });
  it.each(["remover.sh", "instalar.sh", "abrir.sh"])(
    "%s trata recibo sem valor como ilegível, mesmo com o app sem valor também",
    (script) => {
      criarApp("");
      criarRecibo({ valor: "" });

      recusa(script, /recibo está ilegível: falta valor/);
    },
  );
  it.each(["remover.sh", "instalar.sh", "abrir.sh"])(
    "%s avisa que o recibo é de antes do identificador por destino",
    (script) => {
      criarApp("valor-certo");
      criarRecibo({ identificador: "" });

      recusa(script, /versão antiga deste script[\s\S]*remover\.sh/);
    },
  );
  it("não aceita recibo que aponte para o identificador do app de verdade", () => {
    criarApp("valor-certo");
    writeFileSync(
      join(app, "Contents/Info.plist"),
      plist({ CFBundleIdentifier: identidade.identificador }),
    );
    criarRecibo({ identificador: identidade.identificador });

    recusa("remover.sh", /recibo está ilegível/);
  });
  it("fora do destino padrão, cada instalação tem identificador próprio", () => {
    instalacaoDeMentira();
    const outro = { destino: join(pasta, "Outro"), dados: join(pasta, "outros-dados") };
    expect(rodar("instalar.sh", semPortas).status).toBe(0);
    const noOutro = rodar("instalar.sh", {
      DESTINO: outro.destino,
      DADOS: outro.dados,
      PORTA: "3993",
      PORTA_DO_BANCO: "3994",
    });
    expect(noOutro.status, noOutro.stderr).toBe(0);

    const um = identificadorInstalado({ destino, dados });
    const dois = identificadorInstalado(outro);

    const proprio = new RegExp(`^${identidade.identificador}\\.x[0-9a-f]{12}\\.teste$`);
    expect(um).toMatch(proprio);
    expect(dois).toMatch(proprio);
    expect(um).not.toBe(dois);
    // Atualizar não troca: os dados locais são do identificador.
    expect(rodar("instalar.sh", semPortas).status).toBe(0);
    expect(identificadorInstalado({ destino, dados })).toBe(um);
  });
  it("no destino padrão, o identificador é o do app de teste", () => {
    instalacaoDeMentira();
    const casa = join(pasta, "casa");

    const saida = rodar("instalar.sh", { ...semPortas, HOME: casa, DESTINO: "" });

    expect(saida.status, saida.stderr).toBe(0);
    expect(identificadorInstalado({ destino: join(casa, "Applications"), dados })).toBe(
      IDENTIFICADOR,
    );
  });
  it("remover não apaga os dados de um identificador que outro app instalado usa", () => {
    const casa = join(pasta, "casa");
    const vizinho = join(casa, "Applications", `${ARQUIVO}.app`);
    criarApp("valor-de-outro", vizinho);
    criarApp("valor-certo");
    criarRecibo();

    const saida = apagarTudo({ HOME: casa });

    expect(saida.status, saida.stderr).toBe(0);
    expect(saida.stdout).toContain(vizinho);
    expect(saida.stdout).toContain("os dados locais ficam");
    expect(chamadas()).not.toContain("app --apagar-dados");
    expect(existsSync(app)).toBe(false);
    expect(existsSync(vizinho)).toBe(true);
  });
  it("sem o contêiner, remover sem opção não toca no volume nem nas cópias", () => {
    soOVolume();
    const copia = retrato(join(dados, "copias"));

    const saida = rodar("remover.sh");

    expect(saida.status, saida.stderr).toBe(0);
    expect(apagou()).toBe(0);
    expect(retrato(join(dados, "copias"))).toEqual(copia);
    expect(existsSync(app)).toBe(false);
  });
  it("com --apagar-dados, apaga também o volume e as cópias", () => {
    soOVolume();

    const saida = apagarTudo();

    expect(saida.status, saida.stderr).toBe(0);
    expect(apagou()).toBe(1);
    expect(existsSync(dados)).toBe(false);
    expect(existsSync(app)).toBe(false);
  });
  it("remover com opção que não existe não faz nada", () => {
    criarApp("valor-certo");
    criarRecibo();

    const saida = spawnSync("/bin/bash", [script("remover.sh"), "--tudo"], {
      encoding: "utf8",
      env: ambiente(),
    });

    expect(saida.status).toBe(64);
    expect(chamadas()).toEqual([]);
    expect(existsSync(app)).toBe(true);
  });
  it("remover com --apagar-dados encerra o serviço, apaga o banco, os dados e o app", () => {
    const { filho, ...anotado } = processoQualquer();
    criarApp("valor-certo");
    criarRecibo(anotado);
    writeFileSync(join(dados, "de-outra-coisa.txt"), "fica");
    mkdirSync(join(dados, "copias"));
    writeFileSync(join(dados, "copias", "20270101T000000Z-1.dump"), "cópia");

    const saida = apagarTudo();

    expect(saida.status, saida.stderr).toBe(0);
    expect(vivo(filho)).toBe(false);
    expect(chamadas().filter((c) => c.endsWith("apagar") || c === "app --apagar-dados")).toEqual([
      expect.stringMatching(/^node .*app-de-teste\.ts apagar$/),
      "app --apagar-dados",
    ]);
    expect(existsSync(app)).toBe(false);
    // Só o que a instalação criou: o resto da pasta de dados não é dela.
    expect(Object.keys(retrato(dados))).toEqual([join(dados, "de-outra-coisa.txt")]);
  });
  it("remover sem opção tira o app e o serviço, conserva o resto e diz onde ficou", () => {
    const { processo, versao } = instalada();
    mkdirSync(join(dados, "copias"), { recursive: true });
    writeFileSync(join(dados, "copias", "20270101T000000Z-1.dump"), "cópia");
    const valor = noRecibo("valor");

    const saida = rodar("remover.sh");

    expect(saida.status, saida.stderr).toBe(0);
    expect(existsSync(app)).toBe(false);
    expect(noAr(processo)).toBe(false);
    expect(existsSync(join(dados, "versoes"))).toBe(false);
    expect(chamadas().filter((c) => c.endsWith("apagar") || c === "app --apagar-dados")).toEqual(
      [],
    );
    expect(chamadas().filter((c) => c.endsWith("app-de-teste.ts parar"))).toHaveLength(1);
    expect(copias()).toHaveLength(1);
    expect(existsSync(join(dados, "segredos"))).toBe(true);
    for (const onde of [`${noRecibo("projeto")}_dados`, join(dados, "copias"), "--apagar-dados"]) {
      expect(saida.stdout).toContain(onde);
    }

    // Instalar de novo acha o mesmo banco.
    const volta = rodar("instalar.sh", semPortas);
    expect(volta.status, volta.stderr).toBe(0);
    expect(noRecibo("valor")).toBe(valor);
    expect(noRecibo("versao")).not.toBe(versao);
    expect(pedidosAoBanco()).toEqual(["criar"]);
    expect(existsSync(app)).toBe(true);
  });
  it("depois de remover, --apagar-dados ainda apaga o que ficou", () => {
    instalada();
    expect(rodar("remover.sh").status).toBe(0);

    const saida = apagarTudo();

    expect(saida.status, saida.stderr).toBe(0);
    expect(pedidosAoBanco()).toEqual(["criar", "apagar"]);
    expect(existsSync(dados)).toBe(false);
  });
  it.each([
    ["outra coisa", "sim", false],
    ["a confirmação", "APAGAR", true],
  ])(
    "--apagar-dados mostra o que vai sumir e, digitada %s, age de acordo",
    (_, resposta, apaga) => {
      instalada();
      mkdirSync(join(dados, "copias"), { recursive: true });
      writeFileSync(join(dados, "copias", "20270101T000000Z-1.dump"), "cópia");
      const projeto = noRecibo("projeto");

      const saida = noTerminal(resposta);

      for (const some of [app, `${projeto}_dados`, "3 tarefas", "20270101T000000Z-1.dump"]) {
        expect(saida.stdout).toContain(some);
      }
      expect(saida.status === 0).toBe(apaga);
      expect(existsSync(dados)).toBe(!apaga);
      expect(existsSync(app)).toBe(!apaga);
    },
  );
  it("sem terminal para responder, --apagar-dados não apaga nada", () => {
    instalada();
    const antes = retrato(destino);

    const saida = rodar("remover.sh", {}, "--apagar-dados");

    expect(saida.status).not.toBe(0);
    expect(saida.stderr).toContain("--sem-perguntar");
    expect(retrato(destino)).toEqual(antes);
    expect(noAr(noRecibo("processo"))).toBe(true);
    expect(chamadas().filter((c) => c.endsWith("apagar"))).toEqual([]);
  });
});
