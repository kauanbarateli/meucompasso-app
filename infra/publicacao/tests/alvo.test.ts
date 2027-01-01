import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { carregarAmbientes, impressaoDoBanco, impressaoDoSegredo, travar } from "../alvo.ts";
import { regraDaLinha } from "../lib/formatos.ts";
import { semSegredos } from "../lib/redacao.ts";

const banco = (nome: string) => `${nome}.exemplo.invalid:5432/app`;
const url = (usuario: string, hospedeiro: string) => `postgresql://${usuario}@${hospedeiro}`;
const NOMES = ["SESSAO_SEGREDO", "RECIBO_CHAVE", "CRON_SECRET", "SAUDE_SEGREDO"] as const;
/** Os segredos inventados de cada ambiente, sorteados como os de verdade. */
const sortear = () =>
  Object.fromEntries(NOMES.map((nome) => [nome, randomBytes(32).toString("base64url")])) as Record<
    (typeof NOMES)[number],
    string
  >;
const chaveNova = () => randomBytes(32).toString("base64");
const CHAVES = { ensaio: chaveNova(), producao: chaveNova() };
const SEGREDOS = { ensaio: sortear(), producao: sortear() };
const impressoesDe = (ambiente: string, valores: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(valores).map(([nome, valor]) => [
      nome,
      impressaoDoSegredo(nome, ambiente, valor),
    ]),
  );

const variaveisDe = (hospedeiro: string, segredos = SEGREDOS.producao) => ({
  BANCO_MIGRADOR_URL: url("dono", hospedeiro),
  BANCO_SERVICO_URL: url("app_service", hospedeiro),
  CONEXOES_CHAVES: `1:${CHAVES.producao}`,
  ...segredos,
});

let pasta: string;
const gravar = (
  nome: string,
  impressao: string | null,
  {
    onde = pasta,
    segredos = impressoesDe(nome, {
      ...SEGREDOS[nome as "ensaio" | "producao"],
      CONEXOES_CHAVES: CHAVES[nome as "ensaio" | "producao"],
    }),
  }: { onde?: string; segredos?: Record<string, string> | null } = {},
) =>
  writeFileSync(
    join(onde, `${nome}.json`),
    JSON.stringify({
      nome,
      origem: `https://${nome}.exemplo.invalid`,
      regiao: "gru1",
      impressaoDoBanco: impressao,
      impressoesDosSegredos: segredos,
    }),
  );

beforeAll(() => {
  pasta = mkdtempSync(join(tmpdir(), "ambientes-"));
  gravar("ensaio", impressaoDoBanco(url("x", banco("ensaio"))));
  gravar("producao", impressaoDoBanco(url("x", banco("producao"))));
});
afterAll(() => rmSync(pasta, { recursive: true, force: true }));

const pedir = (
  pedido: { alvo?: string; confirmar?: string },
  variaveis: NodeJS.ProcessEnv = variaveisDe(banco("producao")),
) => travar({ pedido, ambientes: carregarAmbientes(pasta), variaveis });
const producao = { alvo: "producao", confirmar: "producao" };

describe("trava de alvo", () => {
  it("abre o alvo escrito, confirmado e com o endereço esperado", () => {
    expect(pedir(producao).ambiente.nome).toBe("producao");
  });

  it.each([
    ["sem alvo", {}],
    ["sem escrever o nome de novo", { alvo: "producao" }],
    ["com outro nome", { alvo: "producao", confirmar: "ensaio" }],
    ["com alvo que não existe", { alvo: "outro", confirmar: "outro" }],
  ])("recusa %s: nenhum comando tem padrão", (_caso, pedido) => {
    expect(() => pedir(pedido)).toThrow(/^Recusado/);
  });

  it.each([
    ["do ensaio nas duas", variaveisDe(banco("ensaio"))],
    [
      "do ensaio só na que migra",
      {
        ...variaveisDe(banco("producao")),
        ...{ BANCO_MIGRADOR_URL: url("dono", banco("ensaio")) },
      },
    ],
    [
      "do ensaio só na do serviço",
      { ...variaveisDe(banco("producao")), BANCO_SERVICO_URL: url("app_service", banco("ensaio")) },
    ],
  ])("recusa o endereço %s, sem mostrar endereço nenhum", (_caso, variaveis) => {
    const erro = (() => {
      try {
        pedir(producao, variaveis);
      } catch (falha) {
        return String(falha);
      }
    })();

    expect(erro).toContain("producao");
    expect(erro).toContain("impressão não bate");
    expect(erro).not.toContain("exemplo.invalid");
    expect(erro).not.toContain("5432");
  });

  it("migra só pela conexão direta", () => {
    const variaveis = {
      ...variaveisDe(banco("producao")),
      BANCO_MIGRADOR_URL: url("dono", "producao-pooler.exemplo.invalid:5432/app"),
    };

    expect(() => pedir(producao, variaveis)).toThrow(/conexão direta/);
  });

  it("aceita a conexão compartilhada do mesmo banco para o serviço", () => {
    const variaveis = {
      ...variaveisDe(banco("producao")),
      BANCO_SERVICO_URL: url("app_service", "producao-pooler.exemplo.invalid:5432/app"),
    };

    expect(pedir(producao, variaveis).ambiente.nome).toBe("producao");
  });

  it("o serviço publicado não recebe o endereço de quem migra", () => {
    const { servico } = pedir(producao);

    expect(Object.keys(servico).sort()).toEqual([
      "APP_ORIGEM",
      "BANCO_SERVICO_URL",
      "CONEXOES_CHAVES",
      "CRON_SECRET",
      "RECIBO_CHAVE",
      "SAUDE_SEGREDO",
      "SESSAO_SEGREDO",
    ]);
  });

  it("as chaves das conexões vão ao serviço, e a atual é conferida", () => {
    const anterior = chaveNova();
    const com = (CONEXOES_CHAVES: string) => () =>
      pedir(producao, { ...variaveisDe(banco("producao")), CONEXOES_CHAVES });
    const duas = `2:${CHAVES.producao},1:${anterior}`;

    expect(com(duas)().servico.CONEXOES_CHAVES).toBe(duas);
    expect(com("")).toThrow(/CONEXOES_CHAVES/);
    expect(com(CHAVES.producao)).toThrow(/número:base64/);
    expect(com(`1:${anterior}`)).toThrow(/impressão não bate/);
    expect(com(`1:${CHAVES.ensaio}`)).toThrow(/é um segredo de ensaio/);
  });

  it("o que se diz na tela esconde a chave com e sem o número", () => {
    const chave = chaveNova();
    const texto = semSegredos(`a ${chave} b 1:${chave}`, { CONEXOES_CHAVES: `1:${chave}` });

    expect(texto).not.toContain(chave);
  });

  it("a configuração que não é sorteada só vai quando existe", () => {
    const { servico } = pedir(producao, {
      ...variaveisDe(banco("producao")),
      CADASTRO_ABERTO: "sim",
      CADASTRO_SO_PARA: "resumo-sintetico",
      CABECALHO_DE_REDE: "x-forwarded-for",
      CONTATO_PARA_DADOS: "",
    });

    expect(servico.CADASTRO_ABERTO).toBe("sim");
    expect(servico.CABECALHO_DE_REDE).toBe("x-forwarded-for");
    expect(servico).not.toHaveProperty("CONTATO_PARA_DADOS");
    expect(servico).not.toHaveProperty("RESPONSAVEL_PELOS_DADOS");
  });

  it("o armazenamento dos arquivos vai inteiro ou não vai", () => {
    const armazenamento = {
      ARMAZENAMENTO_ORIGEM: "https://arquivos.exemplo.invalid",
      ARMAZENAMENTO_REGIAO: "sintetica",
      ARMAZENAMENTO_BUCKET: "sintetico",
      ARMAZENAMENTO_CHAVE: "chave-sintetica",
      ARMAZENAMENTO_SEGREDO: "segredo-sintetico",
      ARMAZENAMENTO_REMOCAO_CHAVE: "chave-de-remocao",
      ARMAZENAMENTO_REMOCAO_SEGREDO: "segredo-de-remocao",
    };
    const base = variaveisDe(banco("producao"));

    expect(pedir(producao, { ...base, ...armazenamento }).servico).toMatchObject(armazenamento);
    expect(pedir(producao, base).servico).not.toHaveProperty("ARMAZENAMENTO_ORIGEM");
    expect(() =>
      pedir(producao, { ...base, ...armazenamento, ARMAZENAMENTO_REMOCAO_SEGREDO: "" }),
    ).toThrow(/ARMAZENAMENTO_REMOCAO_SEGREDO/);
  });

  it("a busca de capas e o contato vão juntos ou não vão", () => {
    const busca = { BUSCA_DE_CAPAS: "ligada", OPEN_LIBRARY_CONTATO: "contato@exemplo.invalid" };
    const base = variaveisDe(banco("producao"));

    expect(pedir(producao, { ...base, ...busca }).servico).toMatchObject(busca);
    const { servico } = pedir(producao, { ...base, BUSCA_DE_CAPAS: "", OPEN_LIBRARY_CONTATO: "" });
    for (const nome of Object.keys(busca)) {
      expect(servico).not.toHaveProperty(nome);
      expect(() => pedir(producao, { ...base, ...busca, [nome]: "" })).toThrow(nome);
    }
  });

  it("a produção não abre o cadastro sem a lista de quem pode", () => {
    const variaveis = { ...variaveisDe(banco("producao")), CADASTRO_ABERTO: "sim" };

    expect(() => pedir(producao, variaveis)).toThrow("CADASTRO_SO_PARA");
  });

  it("o remetente anotado no ambiente chega ao serviço", () => {
    const onde = mkdtempSync(join(tmpdir(), "ambientes-"));
    const impressao = impressaoDoBanco(url("x", banco("producao")));
    gravar("producao", impressao, { onde });
    const arquivo = join(onde, "producao.json");
    const ficha = JSON.parse(readFileSync(arquivo, "utf8"));
    writeFileSync(arquivo, JSON.stringify({ ...ficha, remetente: "a@exemplo.invalid" }));
    try {
      const { servico } = travar({
        pedido: producao,
        ambientes: carregarAmbientes(onde),
        variaveis: variaveisDe(banco("producao")),
      });

      expect(servico.EMAIL_REMETENTE).toBe("a@exemplo.invalid");
    } finally {
      rmSync(onde, { recursive: true, force: true });
    }
  });

  it("onde há envio de verdade, exige EMAIL_SEGREDO e confere o atual", () => {
    const onde = mkdtempSync(join(tmpdir(), "ambientes-"));
    const atual = randomBytes(32).toString("base64url");
    gravar("producao", impressaoDoBanco(url("x", banco("producao"))), {
      onde,
      segredos: impressoesDe("producao", {
        ...SEGREDOS.producao,
        CONEXOES_CHAVES: CHAVES.producao,
        EMAIL_SEGREDO: atual,
      }),
    });
    const arquivo = join(onde, "producao.json");
    const ficha = JSON.parse(readFileSync(arquivo, "utf8"));
    writeFileSync(arquivo, JSON.stringify({ ...ficha, enviaEmail: true }));
    const com = (EMAIL_SEGREDO?: string) =>
      travar({
        pedido: producao,
        ambientes: carregarAmbientes(onde),
        variaveis: {
          ...variaveisDe(banco("producao")),
          ...(EMAIL_SEGREDO && { EMAIL_SEGREDO }),
        },
      });
    try {
      const anterior = randomBytes(32).toString("base64url");

      expect(com(`2:${atual},1:${anterior}`).servico.EMAIL_SEGREDO).toContain(atual);
      expect(() => com()).toThrow(/EMAIL_SEGREDO/);
      expect(() => com(atual)).toThrow(/número:segredo/);
      expect(() => com(`1:${anterior}`)).toThrow(/impressão não bate/);
    } finally {
      rmSync(onde, { recursive: true, force: true });
    }
  });

  it("recusa variável que falta, pelo nome", () => {
    const { RECIBO_CHAVE: _, ...faltando } = variaveisDe(banco("producao"));

    expect(() => pedir(producao, faltando)).toThrow(/RECIBO_CHAVE/);
  });

  it("alvo sem impressão ainda não recebe nada", () => {
    const vazia = mkdtempSync(join(tmpdir(), "ambientes-"));
    try {
      writeFileSync(
        join(vazia, "producao.json"),
        JSON.stringify({ nome: "producao", origem: "x", regiao: "gru1", impressaoDoBanco: null }),
      );

      expect(() =>
        travar({ pedido: producao, ambientes: carregarAmbientes(vazia), variaveis: {} }),
      ).toThrow(/ainda não tem banco/);
    } finally {
      rmSync(vazia, { recursive: true, force: true });
    }
  });

  it("os ambientes do repositório são dois bancos diferentes, em endereços https", () => {
    const doRepositorio = carregarAmbientes(
      fileURLToPath(new URL("../../ambientes/", import.meta.url)),
    );
    const impressoes = [...doRepositorio.values()].map((ambiente) => ambiente.impressaoDoBanco);

    expect([...doRepositorio.keys()].sort()).toEqual(["ensaio", "producao"]);
    for (const ambiente of doRepositorio.values()) {
      expect(Object.keys(ambiente.impressoesDosSegredos ?? {}).sort()).toEqual(
        [...NOMES, "CONEXOES_CHAVES"].sort(),
      );
    }
    expect(new Set(impressoes).size).toBe(2);
    // Inventados até a primeira publicação; depois, os de verdade.
    for (const { origem } of doRepositorio.values()) expect(origem).toMatch(/^https:\/\/[^/]+$/);
    expect(new Set([...doRepositorio.values()].map(({ origem }) => origem)).size).toBe(2);
    // A impressão não pode parecer segredo à busca, ou a verificação para em todo mundo.
    for (const nome of doRepositorio.keys()) {
      const ficha = fileURLToPath(new URL(`../../ambientes/${nome}.json`, import.meta.url));
      for (const linha of readFileSync(ficha, "utf8").split("\n")) {
        expect(regraDaLinha(linha)).toBeNull();
      }
    }
  });

  it("os ambientes do repositório publicam em dois projetos diferentes", () => {
    const doRepositorio = carregarAmbientes(
      fileURLToPath(new URL("../../ambientes/", import.meta.url)),
    );
    const projetos = [...doRepositorio.values()].map((ambiente) => ambiente.projetoNaVercel);

    expect(projetos.every(Boolean)).toBe(true);
    expect(new Set(projetos).size).toBe(2);
  });

  it("dois ambientes no mesmo projeto da Vercel são recusados", () => {
    const iguais = mkdtempSync(join(tmpdir(), "ambientes-"));
    try {
      for (const nome of ["ensaio", "producao"]) {
        writeFileSync(
          join(iguais, `${nome}.json`),
          JSON.stringify({ nome, projetoNaVercel: "prj_um" }),
        );
      }

      expect(() => carregarAmbientes(iguais)).toThrow(/mesmo projeto/);
    } finally {
      rmSync(iguais, { recursive: true, force: true });
    }
  });

  it("dois ambientes no mesmo banco são recusados", () => {
    const iguais = mkdtempSync(join(tmpdir(), "ambientes-"));
    try {
      const impressaoDoBancoDele = impressaoDoBanco(url("x", banco("um")));
      for (const nome of ["ensaio", "producao"]) {
        writeFileSync(
          join(iguais, `${nome}.json`),
          JSON.stringify({
            nome,
            origem: "x",
            regiao: "gru1",
            impressaoDoBanco: impressaoDoBancoDele,
          }),
        );
      }

      expect(() => carregarAmbientes(iguais)).toThrow(/mesmo banco/);
    } finally {
      rmSync(iguais, { recursive: true, force: true });
    }
  });
});

describe("segredos da aplicação", () => {
  const erroDe = (variaveis: NodeJS.ProcessEnv, ambientes = carregarAmbientes(pasta)) => {
    try {
      travar({ pedido: producao, ambientes, variaveis });
      return "aceitou";
    } catch (falha) {
      return String(falha);
    }
  };
  const producaoCom = (troca: Record<string, string>) => ({
    ...variaveisDe(banco("producao")),
    ...troca,
  });

  it.each(NOMES)("o %s do ensaio não entra na produção", (nome) => {
    const erro = erroDe(producaoCom({ [nome]: SEGREDOS.ensaio[nome] }));

    expect(erro).toContain(`${nome} é um segredo de ensaio`);
    expect(erro).not.toContain(SEGREDOS.ensaio[nome]);
  });

  it.each([
    ["vazio", "", /falta a variável de ambiente SAUDE_SEGREDO/],
    ["só espaços", "   ", /SAUDE_SEGREDO tem espaço ou quebra de linha nas pontas/],
    ["com quebra de linha no fim", `${"a".repeat(43)}\n`, /nas pontas/],
    ["com espaço no começo", ` ${"a".repeat(43)}`, /nas pontas/],
    ["curto demais", "a".repeat(42), /SAUDE_SEGREDO é curto demais/],
    ["que não é o anotado", "a".repeat(43), /SAUDE_SEGREDO.*impressão não bate/],
  ])("recusa segredo %s", (_caso, valor, motivo) => {
    expect(erroDe(producaoCom({ SAUDE_SEGREDO: valor }))).toMatch(motivo);
  });

  it("ambiente sem impressão de segredo não recebe nada", () => {
    const outra = mkdtempSync(join(tmpdir(), "ambientes-"));
    try {
      gravar("producao", impressaoDoBanco(url("x", banco("producao"))), {
        onde: outra,
        segredos: null,
      });

      expect(erroDe(variaveisDe(banco("producao")), carregarAmbientes(outra))).toMatch(
        /ainda não tem a impressão de SESSAO_SEGREDO/,
      );
    } finally {
      rmSync(outra, { recursive: true, force: true });
    }
  });

  it("a mesma impressão em dois ambientes é recusada ao carregar", () => {
    const outra = mkdtempSync(join(tmpdir(), "ambientes-"));
    try {
      const copiadas = impressoesDe("ensaio", SEGREDOS.ensaio);
      gravar("ensaio", impressaoDoBanco(url("x", banco("ensaio"))), {
        onde: outra,
        segredos: copiadas,
      });
      gravar("producao", impressaoDoBanco(url("x", banco("producao"))), {
        onde: outra,
        segredos: copiadas,
      });

      expect(() => carregarAmbientes(outra)).toThrow(/mesma impressão de segredo/);
    } finally {
      rmSync(outra, { recursive: true, force: true });
    }
  });

  it("o mesmo valor anotado nos dois ambientes é recusado ao publicar", () => {
    const outra = mkdtempSync(join(tmpdir(), "ambientes-"));
    try {
      const repetido = SEGREDOS.ensaio;
      for (const nome of ["ensaio", "producao"]) {
        gravar(nome, impressaoDoBanco(url("x", banco(nome))), {
          onde: outra,
          segredos: impressoesDe(nome, repetido),
        });
      }

      expect(erroDe(variaveisDe(banco("producao"), repetido), carregarAmbientes(outra))).toContain(
        "é um segredo de ensaio",
      );
    } finally {
      rmSync(outra, { recursive: true, force: true });
    }
  });
});

describe("o comando que sorteia os segredos", () => {
  const comando = fileURLToPath(new URL("../sortear.ts", import.meta.url));
  const rodar = (...argumentos: string[]) =>
    spawnSync(process.execPath, [comando, ...argumentos], { encoding: "utf8" });

  it("grava os valores em um arquivo só do dono e mostra só as impressões", () => {
    const fora = mkdtempSync(join(tmpdir(), "segredos-"));
    try {
      const arquivo = join(fora, "ensaio");
      const saida = rodar("--alvo", "ensaio", "--saida", arquivo);

      expect(saida.stderr).toBe("");
      const { impressoesDosSegredos } = JSON.parse(saida.stdout);
      const valores = Object.fromEntries(
        readFileSync(arquivo, "utf8")
          .trim()
          .split("\n")
          // O base64 das chaves das conexões termina em "=": corta só no primeiro.
          .map((linha) => [
            linha.slice(0, linha.indexOf("=")),
            linha.slice(linha.indexOf("=") + 1),
          ]),
      );
      expect(statSync(arquivo).mode & 0o777).toBe(0o600);
      const gravados = [...NOMES, "EMAIL_SEGREDO", "CONEXOES_CHAVES"].map(
        (nome) => `ENSAIO_${nome}`,
      );
      expect(Object.keys(valores).sort()).toEqual(gravados.sort());
      const doEmail = (valores.ENSAIO_EMAIL_SEGREDO ?? "").replace(/^1:/, "");
      expect(valores.ENSAIO_EMAIL_SEGREDO).toBe(`1:${doEmail}`);
      expect(impressoesDosSegredos.EMAIL_SEGREDO).toBe(
        impressaoDoSegredo("EMAIL_SEGREDO", "ensaio", doEmail),
      );
      const [, dasConexoes = ""] =
        /^1:([A-Za-z0-9+/]{43}=)$/.exec(valores.ENSAIO_CONEXOES_CHAVES ?? "") ?? [];
      expect(impressoesDosSegredos.CONEXOES_CHAVES).toBe(
        impressaoDoSegredo("CONEXOES_CHAVES", "ensaio", dasConexoes),
      );
      expect(saida.stdout).not.toContain(dasConexoes);
      for (const nome of NOMES) {
        const valor = valores[`ENSAIO_${nome}`] as string;
        expect(Buffer.from(valor, "base64url")).toHaveLength(32);
        expect(impressoesDosSegredos[nome]).toBe(impressaoDoSegredo(nome, "ensaio", valor));
        expect(saida.stdout).not.toContain(valor);
      }
      // Não passa por cima do que já existe.
      expect(rodar("--alvo", "ensaio", "--saida", arquivo).status).toBe(1);
    } finally {
      rmSync(fora, { recursive: true, force: true });
    }
  });

  it.each([
    ["sem dizer onde gravar", ["--alvo", "ensaio"]],
    ["com um ambiente que não existe", ["--alvo", "outro", "--saida", "/dev/null/x"]],
    [
      "dentro do repositório",
      ["--alvo", "ensaio", "--saida", fileURLToPath(new URL("../segredos-novos", import.meta.url))],
    ],
  ])("recusa %s", (_caso, argumentos) => {
    const saida = rodar(...argumentos);

    expect(saida.status).toBe(1);
    expect(saida.stderr).toMatch(/^Recusado/);
    expect(saida.stdout).toBe("");
  });
});
