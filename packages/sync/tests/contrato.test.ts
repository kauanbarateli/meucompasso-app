import { readdirSync, readFileSync } from "node:fs";
import { armazemEmMemoria, transporteEmMemoria } from "@app/sync/memoria";
import { criarMotor, type Transporte } from "@app/sync/motor";
import type { RespostaDeRecebimento } from "@app/sync/protocolo";
import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";
import { describe, expect, test } from "vitest";
import { CATALOGO, cenario, criarTarefa, editar, excluir, geradorRepetivel } from "./apoio.ts";

const PASTA = new URL("../../../contracts/sync/v1/", import.meta.url);
const ler = (nome: string) => JSON.parse(readFileSync(new URL(nome, PASTA), "utf8"));

const ajv = new Ajv2020({ allErrors: true, strict: false });
const compilados = new Map<string, ValidateFunction>();
function esquema(tipo: string): ValidateFunction {
  const pronto = compilados.get(tipo) ?? ajv.compile(ler(`${tipo}.schema.json`));
  compilados.set(tipo, pronto);
  return pronto;
}

function conferir(tipo: string, valor: unknown) {
  const valido = esquema(tipo);
  expect(valido(valor) ? "" : `${tipo}: ${ajv.errorsText(valido.errors)}`).toBe("");
}

const exemplos = readdirSync(PASTA).filter(
  (nome) => /^(lote|recebimento|cursor|exclusao)/.test(nome) && nome.endsWith(".exemplo.json"),
);

/** O comando, o recibo e a recusa têm esquema próprio, citado pelos do lote. */
interface ComCitados {
  commands?: unknown[];
  results?: { receipt?: unknown; error?: unknown }[];
  request_id?: string;
  error?: unknown;
}

function conferirCitados({ commands = [], results = [], request_id, error }: ComCitados) {
  for (const comando of commands) conferir("comando", comando);
  for (const item of results) {
    if (item.receipt) conferir("recibo", item.receipt);
    if (item.error) conferir("erro", { request_id: "", error: item.error });
  }
  if (error) conferir("erro", { request_id, error });
}

describe("contrato sync/v1: lote e recebimento", () => {
  test.each(exemplos)("o exemplo %s segue o esquema", (nome) => {
    conferir(nome.split(".")[0] ?? "", ler(nome));
  });

  test.each(exemplos)("em %s, comando, recibo e recusa seguem os seus esquemas", (nome) => {
    conferirCitados(ler(nome));
  });

  test("o servidor lê o lote de exemplo", () => {
    const { servidor } = cenario();
    const resposta = servidor.enviar(
      servidor.abrirSessao("conta-a"),
      ler("lote.tres-comandos.exemplo.json"),
    );
    conferir("lote-resposta", resposta);
    expect("results" in resposta && resposta.results).toMatchObject([
      { receipt: { result: "applied" } },
      { receipt: { result: "applied" } },
      { receipt: { result: "rejected", code: "nao_encontrado" } },
    ]);
  });

  test("o motor lê as páginas, a exclusão e o cursor vencido dos exemplos", async () => {
    const { relogio } = cenario();
    const respostas = [
      "recebimento-resposta.pagina.exemplo.json",
      "recebimento-resposta.exclusao.exemplo.json",
      "recebimento-resposta.cursor-vencido.exemplo.json",
      "lote-resposta.sem-sessao.exemplo.json",
    ].map(ler);
    const cursores: (string | null)[] = [];
    const transporte: Transporte = {
      titular: "conta-a",
      enviar: () => Promise.reject(new Error("nada a enviar")),
      receber: async ({ request_id, cursor }) => {
        cursores.push(cursor);
        return { ...respostas.shift(), request_id } as RespostaDeRecebimento;
      },
    };
    const motor = criarMotor({
      armazem: armazemEmMemoria("conta-a"),
      transporte,
      relogio,
      ids: geradorRepetivel(relogio, 1),
      catalogo: CATALOGO,
    });

    expect(await motor.sincronizar()).toEqual({ situacao: "em_dia" });
    expect((await motor.visao()).registros).toMatchObject([
      { fields: { title: "Enviar a proposta" }, version: 2 },
    ]);
    expect(await motor.sincronizar()).toEqual({ situacao: "pausado", codigo: "sem_sessao" });
    expect(cursores).toEqual([null, "1:42", "1:43", null]);
  });

  test("tudo o que o motor e o servidor trocam segue os esquemas", async () => {
    const { servidor, relogio, aparelho } = cenario({ tamanhoDaPagina: 2 });
    const direto = transporteEmMemoria(servidor, servidor.abrirSessao("conta-a"), "conta-a");
    const trocados = new Set<string>();
    function anotar<T extends object>(tipo: string, valor: T): T {
      conferir(tipo, valor);
      conferirCitados(valor);
      trocados.add(tipo);
      return valor;
    }
    const motor = criarMotor({
      armazem: armazemEmMemoria("conta-a"),
      transporte: {
        titular: "conta-a",
        enviar: async (pedido) =>
          anotar("lote-resposta", await direto.enviar(anotar("lote", pedido))),
        receber: async (pedido) =>
          anotar("recebimento-resposta", await direto.receber(anotar("recebimento", pedido))),
      },
      relogio,
      ids: geradorRepetivel(relogio, 3),
      catalogo: CATALOGO,
    });

    const web = aparelho("conta-a");
    for (const titulo of ["T1", "T2", "T3"]) await criarTarefa(web, titulo);
    await web.motor.sincronizar();
    await motor.sincronizar();
    const [primeiro, segundo] = (await motor.visao()).registros;
    await editar(web, primeiro?.entity_id ?? "", { title: "Da web" });
    await excluir(web, segundo?.entity_id ?? "");
    await web.motor.sincronizar();
    await editar(motor, primeiro?.entity_id ?? "", { title: "Do Mac" });
    await motor.sincronizar();
    await motor.sincronizar();

    expect([...trocados].sort()).toEqual([
      "lote",
      "lote-resposta",
      "recebimento",
      "recebimento-resposta",
    ]);
  });
});
