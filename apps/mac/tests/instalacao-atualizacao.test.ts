/** Instalar e atualizar: versões, cópias, migração e interrupções. Os ajudantes e o que é de mentira: `instalacao-de-mentira.ts`. */
// @vitest-environment node
import { spawn } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  ambiente,
  app,
  chamadas,
  comMigracaoNova,
  copia,
  copias,
  criarApp,
  criarRecibo,
  dados,
  destino,
  falharNaTroca,
  falhou,
  instalacaoDeMentira,
  instalada,
  ler,
  migracaoAplicada,
  noAr,
  noRecibo,
  paradas,
  pasta,
  pedidosAoBanco,
  provocar,
  registro,
  rodar,
  script,
  semPortas,
  travas,
  versoes,
} from "./instalacao-de-mentira.ts";

travas(() => {
  it("o serviço roda de uma versão dentro da pasta de dados, e não da cópia", () => {
    const { versao } = instalada();

    const aqui = ler(join(pasta, "servidores")).at(-1);
    expect(aqui).toContain(`/dados/versoes/${versao}/apps/web`);
    expect(existsSync(join(dados, "versoes", versao, "apps/web/.next/static/a.js"))).toBe(true);
    // A cópia pode sumir inteira: a versão instalada continua lá, completa.
    rmSync(join(copia, "apps/web"), { recursive: true });
    expect(existsSync(join(dados, "versoes", versao, "apps/web/server.js"))).toBe(true);
  });
  it("sobe o servidor pelo caminho inteiro, para o título do processo não levar o ambiente", () => {
    const { versao } = instalada();

    // Com a linha de comando curta, o título que o Next dá ao processo sai cortado, e o `ps`
    // mostra no lugar um pedaço do ambiente, onde estão os segredos.
    const subida = chamadas()
      .filter((c) => c.endsWith("server.js"))
      .at(-1);
    expect(subida).toMatch(new RegExp(`^node /.*/versoes/${versao}/apps/web/server\\.js$`));
  });
  it("compila e confere antes de parar o serviço, e só então troca", () => {
    const antes = instalada();

    const saida = rodar("instalar.sh", semPortas);

    expect(saida.status, saida.stderr).toBe(0);
    expect(paradas()).toBe(1);
    expect(noAr(antes.processo)).toBe(false);
    expect(noAr(noRecibo("processo"))).toBe(true);
    expect(noRecibo("versao")).not.toBe(antes.versao);
  });
  it.each([
    ["compilação quebrada", "falha-compilacao", /ao compilar o serviço/],
    ["dependência fora do lugar", "fora", /ao preparar a versão nova/],
  ])("%s: o serviço anterior nem chega a parar", (_, falha, etapa) => {
    const antes = instalada();
    provocar(falha);

    const saida = rodar("instalar.sh", semPortas);

    falhou(saida, antes, etapa, /^A versão anterior continua no ar\.$/);
    expect(noRecibo("processo")).toBe(antes.processo);
    expect(noAr(antes.processo)).toBe(true);
    expect(registro()).toMatch(/provocado|fora do lugar/);
  });
  it("Ctrl-C na compilação: o serviço anterior continua no ar", async () => {
    const antes = instalada();
    provocar("interrompe");

    // Grupo próprio, como o de um terminal: o sinal alcança o script e a compilação.
    const filho = spawn("/bin/bash", [script("instalar.sh")], {
      env: ambiente(semPortas),
      detached: true,
    });
    let stderr = "";
    filho.stderr?.on("data", (pedaco) => {
      stderr += pedaco;
    });
    const status = await new Promise<number | null>((pronto) => filho.on("close", pronto));

    falhou({ status, stderr }, antes, /ao compilar o serviço/, /continua no ar/);
    expect(noAr(antes.processo)).toBe(true);
  });
  it("falha na migração: diz qual e religa a versão anterior", () => {
    const antes = instalada();
    provocar("falha-migracao");

    const saida = rodar("instalar.sh", { ...semPortas, PORTA: "3995" });

    const volta = /^A versão anterior voltou ao ar\.$/;
    falhou(saida, antes, /migração 999999999999_quebrada\.sql/, volta);
    expect(noAr(noRecibo("processo"))).toBe(true);
    expect(ler(join(pasta, "servidores")).at(-1)).toContain(antes.versao);
  });
  it("falha ao trocar o app: o anterior fica e a versão anterior volta", () => {
    const antes = instalada();
    falharNaTroca();

    const saida = rodar("instalar.sh", semPortas);

    falhou(saida, antes, /ao trocar o app/, /voltou ao ar/);
    expect(registro()).toContain("falha provocada");
    expect(noAr(noRecibo("processo"))).toBe(true);
  });
  it("se a versão anterior não voltar, diz com clareza e o comando para tentar", () => {
    const antes = instalada();
    falharNaTroca();
    // Sobem a instalação, a prova da nova e a conferência da anterior. A quarta, a volta, falha.
    provocar("falha-servidor", String(ler(join(pasta, "servidores")).length + 3));

    const saida = rodar("instalar.sh", semPortas);

    falhou(saida, antes, /ao trocar o app/, /NÃO voltou.*abrir\.sh/);
  });
  it.each([
    ["DESCONHECIDA", /mais antiga que o app instalado[\s\S]*999999999999_nova\.sql/],
    ["ALTERADA", /999999999999_nova\.sql[\s\S]*diferente/],
  ])("banco com migração %s: recusa antes de compilar ou parar", (tipo, motivo) => {
    const antes = instalada();
    provocar("conferencia", `${tipo}: 999999999999_nova.sql\n`);
    const jaFeitas = chamadas().filter((c) => c.startsWith("pnpm")).length;

    const saida = rodar("instalar.sh", semPortas);

    expect(saida.status).not.toBe(0);
    expect(saida.stderr).toMatch(motivo);
    expect(saida.stderr).toContain("Nada foi feito.");
    expect(chamadas().filter((c) => c.startsWith("pnpm"))).toHaveLength(jaFeitas);
    expect([noRecibo("versao"), noRecibo("processo")]).toEqual([antes.versao, antes.processo]);
    expect(noAr(antes.processo)).toBe(true);
  });
  it("sem migração a aplicar, não faz cópia do banco", () => {
    instalada();

    expect(rodar("instalar.sh", semPortas).status).toBe(0);
    expect(copias()).toEqual([]);
    expect(chamadas().filter((c) => c.includes("pg_dump"))).toEqual([]);
  });
  it("copia o banco antes de migrar, só para a pessoa, e, atualizado, guarda as duas últimas", () => {
    instalada();
    comMigracaoNova();

    const nomes: string[] = [];
    for (let vez = 0; vez < 3; vez += 1) {
      writeFileSync(join(pasta, "chamadas"), "");
      provocar("banco", `tarefa ${vez} `);
      const saida = rodar("instalar.sh", semPortas);
      expect(saida.status, saida.stderr).toBe(0);
      nomes.push(...copias().filter((nome) => !nomes.includes(nome)));
    }

    const feitas = chamadas();
    const copiou = feitas.findIndex((c) => c.includes("pg_dump"));
    const migrou = feitas.findIndex((c) => c.endsWith("app-de-teste.ts atualizar"));
    expect(copiou).toBeGreaterThanOrEqual(0);
    expect(copiou).toBeLessThan(migrou);
    expect(nomes).toHaveLength(3);
    expect(copias()).toEqual(nomes.slice(1));
    const arquivo = join(dados, "copias", nomes[2] ?? "");
    expect(readFileSync(arquivo, "utf8")).toContain("fim");
    expect(statSync(arquivo).mode & 0o777).toBe(0o600);
  });
  it("se a cópia falhar, não migra, não deixa pedaço e a anterior volta", () => {
    const antes = instalada();
    comMigracaoNova();
    provocar("falha-copia");

    const saida = rodar("instalar.sh", semPortas);

    falhou(saida, antes, /ao copiar o banco antes de migrar/, /voltou ao ar/);
    expect(copias()).toEqual([]);
    expect(migracaoAplicada()).toBe(false);
  });
  it("Ctrl-C no meio da cópia não deixa meia cópia com cara de boa", async () => {
    const antes = instalada();
    comMigracaoNova();
    provocar("interrompe-copia");

    const filho = spawn("/bin/bash", [script("instalar.sh")], {
      env: ambiente(semPortas),
      detached: true,
    });
    let stderr = "";
    filho.stderr?.on("data", (pedaco) => {
      stderr += pedaco;
    });
    const status = await new Promise<number | null>((pronto) => filho.on("close", pronto));

    falhou({ status, stderr }, antes, /ao copiar o banco antes de migrar/, /voltou ao ar/);
    expect(copias()).toEqual([]);
    expect(migracaoAplicada()).toBe(false);
  });
  it("um segundo Ctrl-C e o Terminal fechado não interrompem a arrumação", async () => {
    instalacaoDeMentira();
    falharNaTroca();
    provocar("interrompe-limpeza");

    const filho = spawn("/bin/bash", [script("instalar.sh")], {
      env: ambiente(semPortas),
      detached: true,
    });
    await new Promise((pronto) => filho.on("close", pronto));

    expect(readdirSync(dados)).toEqual(["falha.log"]);
    expect(readdirSync(destino)).toEqual([]);
  });
  it.each([
    ["sem o app", false],
    ["com o app já no lugar", true],
  ])("instalação cortada no meio, %s: instalar de novo recomeça sozinho", (_, comApp) => {
    instalacaoDeMentira();
    if (comApp) criarApp("valor-certo");
    criarRecibo();
    mkdirSync(join(dados, "versoes/v-pela-metade"), { recursive: true });
    writeFileSync(join(dados, "segredos"), "SESSAO_SEGREDO=velho\n");

    const saida = rodar("instalar.sh", semPortas);

    expect(saida.status, saida.stderr).toBe(0);
    expect(pedidosAoBanco()).toEqual(["apagar", "criar"]);
    expect(noRecibo("valor")).not.toBe("valor-certo");
    expect(versoes()).toEqual([noRecibo("versao")]);
  });
  it("app apagado à mão: instalar de novo o repõe, com o mesmo banco", () => {
    instalada();
    const valor = noRecibo("valor");
    rmSync(app, { recursive: true });

    const saida = rodar("instalar.sh", semPortas);

    expect(saida.status, saida.stderr).toBe(0);
    expect(saida.stdout).toContain("instalar de novo");
    expect(noRecibo("valor")).toBe(valor);
    expect(pedidosAoBanco()).toEqual(["criar"]);
    expect(existsSync(join(app, "Contents/Resources/recibo"))).toBe(true);
  });
  it.each([
    ["no lugar do app", () => app],
    ["no lugar da pasta de destino", () => destino],
  ])("link quebrado %s é recusado e fica onde está", (_, onde) => {
    instalacaoDeMentira();
    mkdirSync(join(onde(), ".."), { recursive: true });
    symlinkSync(join(pasta, "nada"), onde());

    const saida = rodar("instalar.sh", semPortas);

    expect(saida.status).not.toBe(0);
    expect(saida.stderr).toContain("link");
    expect(saida.stderr).toContain("Nada foi feito.");
    expect(lstatSync(onde()).isSymbolicLink()).toBe(true);
    expect(existsSync(dados)).toBe(false);
  });
  it("PORTA nova só entra no recibo quando a troca termina", () => {
    instalada();

    const saida = rodar("instalar.sh", { ...semPortas, PORTA: "3995" });

    expect(saida.status, saida.stderr).toBe(0);
    expect(noRecibo("porta")).toBe("3995");
  });
  it("guarda a versão atual e a anterior, e apaga as mais velhas que criou", () => {
    const primeira = instalada().versao;
    mkdirSync(join(dados, "versoes/de-outra-coisa"));
    expect(rodar("instalar.sh", semPortas).status).toBe(0);
    const segunda = noRecibo("versao");
    expect(rodar("instalar.sh", semPortas).status).toBe(0);
    const terceira = noRecibo("versao");

    expect(new Set([primeira, segunda, terceira]).size).toBe(3);
    expect(versoes()).toEqual(["de-outra-coisa", segunda, terceira].sort());
    expect(noRecibo("anterior")).toBe(segunda);
  });
  it("falha na troca de uma instalação desfaz o que ela criou, e guarda o registro", () => {
    instalacaoDeMentira();
    falharNaTroca();

    const saida = rodar("instalar.sh", semPortas);

    expect(saida.status).not.toBe(0);
    expect(saida.stderr).toContain("foi desfeito");
    expect(saida.stderr).toContain(join(dados, "falha.log"));
    expect(registro()).toContain("falha provocada");
    expect(chamadas().filter((c) => c.endsWith("apagar"))).toHaveLength(1);
    expect(readdirSync(dados)).toEqual(["falha.log"]);
    expect(readdirSync(destino)).toEqual([]);
    // E instalar de novo não pede para apagar pasta à mão.
    rmSync(join(pasta, "bin/mv"));
    expect(rodar("instalar.sh", semPortas).status).toBe(0);
  });
});
