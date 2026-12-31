/** O endereço se esconde onde nasce: inspeção, JSON e erro, antes de qualquer filtro de saída. */
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { cliDoNeon, oculto } from "../cli.ts";
import { abrirConexao } from "../preparo.ts";
import { registroNaMemoria } from "../registro.ts";
import { abrirProjeto } from "../temporaria.ts";
import { MARCADOR, NOME_DO_PROJETO, PROJETO, simuladorDoNeon } from "./simulador.ts";

const vazou = /ep-nome|neon\.tech|10\.11\.12\.13|2600:1f1e|segredoDoPapel/;
const tudo = (valor: unknown) => inspect(valor, { showHidden: true, depth: 8, getters: true });

it("o endereço inspecionado não mostra o computador nem a senha", async () => {
  const neon = simuladorDoNeon();
  const projeto = abrirProjeto({
    projeto: PROJETO,
    nomeDoProjeto: NOME_DO_PROJETO,
    executar: neon.executar,
    registro: registroNaMemoria(),
  });
  const temporaria = await projeto.criar();
  await temporaria.criarAcesso();

  const enderecos = await temporaria.enderecos();

  const { direta, compartilhada } = enderecos;
  expect(direta.revelar()).toMatchObject({ senha: MARCADOR });
  expect(direta.revelar().host).toMatch(/neon\.tech$/);
  // Nem um getter entrega o segredo a quem percorre o objeto.
  const getters = Object.values(Object.getOwnPropertyDescriptors(Object.getPrototypeOf(direta)));
  expect(getters.filter((descritor) => descritor.get)).toEqual([]);
  for (const texto of [tudo(enderecos), JSON.stringify(enderecos), `${direta} ${compartilhada}`]) {
    expect(texto).not.toMatch(/ep-|neon\.tech/);
    expect(texto).not.toContain(MARCADOR);
  }
});

/** Formas que um filtro de texto deixa passar: IPv6 encurtado, JSON e aspas. */
const COM_ENDERECO = [
  "connect ETIMEDOUT 2600:1f1e::a1:5432",
  '{"host":"ep-nome-azul.neon.tech","password":"segredoDoPapel com espaco"}',
  "password='segredoDoPapel entre aspas' (10.11.12.13)",
].join("; ");

describe("a mensagem de erro já nasce sem endereço", () => {
  it("no CLI, só o código de saída e uma frase daqui", async () => {
    const porta = cliDoNeon(
      PROJETO,
      async () => ({ codigo: 7, saida: COM_ENDERECO, erro: `ERROR: ${COM_ENDERECO}\n` }),
      () => [],
    );

    const erro = await porta.listar().catch((falha: unknown) => falha);

    expect(erro).toBeInstanceOf(Error);
    expect((erro as Error).message).toBe(
      "neon branches list falhou (saída 7). A saída do CLI não é repetida aqui.",
    );
    expect(tudo(erro)).not.toMatch(vazou);
  });

  it("na conexão com o banco, só o código", async () => {
    const erro = await abrirConexao(
      { host: "ep-nome-azul.exemplo.invalid", user: "u", password: "p", database: "b" },
      0,
    ).catch((falha: unknown) => falha);

    expect((erro as Error).message).toBe("conexão falhou (código ENOTFOUND)");
    expect(tudo(erro)).not.toMatch(vazou);
    expect(erro).toMatchObject({ code: "ENOTFOUND" });
  });
});

it("os dados do banco das suítes não aparecem na inspeção, e seguem inteiros para os processos", () => {
  const banco = oculto({
    host: "ep-nome-azul.neon.tech",
    hostDoServico: "ep-nome-azul-pooler.neon.tech",
    senha: "segredoDoPapel123",
    porta: 5432,
  });

  expect(`${inspect(banco)} ${JSON.stringify({ banco })}`).not.toMatch(vazou);
  expect(structuredClone(banco)).toEqual({
    host: "ep-nome-azul.neon.tech",
    hostDoServico: "ep-nome-azul-pooler.neon.tech",
    senha: "segredoDoPapel123",
    porta: 5432,
  });
});
