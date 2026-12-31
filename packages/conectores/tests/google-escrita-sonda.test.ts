// Sonda da revisão do MC11-04. NÃO foi rodada. Destino: packages/conectores/tests/google-escrita-sonda.test.ts
import { expect, it } from "vitest";
import { criarConectorDaAgendaGoogle } from "../google/escrita.ts";
import type { PedidoExterno } from "../operacao.ts";

const base: PedidoExterno = {
  chave: "chave-sintetica",
  tipo: "agenda.editar",
  titular: "titular-a",
  conta: "conexao-a",
  alvo: JSON.stringify({ calendario: "agenda-a", evento: "evento-a", avisar: false }),
  versaoObservada: '"versao-1"',
  mudancas: [],
};

function bancada(evento: Record<string, unknown>) {
  const corpos: Record<string, unknown>[] = [];
  const conector = criarConectorDaAgendaGoogle({
    async transportar(requisicao) {
      if (new URL(requisicao.url).pathname.includes("/calendarList/"))
        return Response.json({ accessRole: "owner" });
      if (requisicao.method === "GET")
        return Response.json({ etag: '"versao-1"', organizer: { self: true }, ...evento });
      corpos.push((await requisicao.json()) as Record<string, unknown>);
      return Response.json({ id: "evento-a" });
    },
    async comAcesso(_titular, _conta, usar) {
      await usar("acesso-sintetico");
      return true;
    },
  });
  return { conector, corpos };
}

it("de dia inteiro para horário, anula a data que o PATCH do Google manteria", async () => {
  const { conector, corpos } = bancada({
    start: { date: "2026-12-30" },
    end: { date: "2026-12-31" },
  });
  await conector.executar(
    {
      ...base,
      mudancas: [
        { campo: "start", antes: "2026-12-30", depois: "2026-12-30T12:00:00.000Z" },
        { campo: "end", antes: "2026-12-31", depois: "2026-12-30T13:00:00.000Z" },
        { campo: "all_day", antes: "true", depois: "false" },
      ],
    },
    new AbortController().signal,
  );
  expect(corpos[0]).toMatchObject({ start: { date: null }, end: { date: null } });
});

it("reconhece o mesmo instante escrito com o deslocamento da agenda", async () => {
  const { conector } = bancada({
    start: { dateTime: "2026-12-30T11:00:00-03:00" },
    end: { dateTime: "2026-12-30T12:00:00-03:00" },
  });
  expect(
    await conector.conferir(
      {
        ...base,
        mudancas: [
          { campo: "start", antes: null, depois: "2026-12-30T14:00:00.000Z" },
          { campo: "end", antes: null, depois: "2026-12-30T15:00:00.000Z" },
        ],
      },
      new AbortController().signal,
    ),
  ).toEqual({ situacao: "encontrado" });
});

it("de horário para dia inteiro anula dateTime", async () => {
  const { conector, corpos } = bancada({
    start: { dateTime: "2026-12-30T12:00:00.000Z" },
    end: { dateTime: "2026-12-30T13:00:00.000Z" },
  });
  await conector.executar(
    {
      ...base,
      mudancas: [
        { campo: "start", antes: "2026-12-30T12:00:00.000Z", depois: "2026-12-30" },
        { campo: "end", antes: "2026-12-30T13:00:00.000Z", depois: "2026-12-31" },
        { campo: "all_day", antes: "false", depois: "true" },
      ],
    },
    new AbortController().signal,
  );
  expect(corpos[0]).toMatchObject({ start: { dateTime: null }, end: { dateTime: null } });
});

it("um evento cancelado não comprova a alteração", async () => {
  const { conector } = bancada({ status: "cancelled", summary: "Título escolhido" });
  const pedido: PedidoExterno = {
    ...base,
    mudancas: [{ campo: "title", antes: "Anterior", depois: "Título escolhido" }],
  };
  expect(await conector.conferir(pedido, new AbortController().signal)).toEqual({
    situacao: "nao_da_para_provar",
  });
  expect(await conector.executar(pedido, new AbortController().signal)).toEqual({
    situacao: "sem_permissao",
  });
});

it("401 não é recusa definitiva e não autoriza apagar o texto da proposta", async () => {
  const conector = criarConectorDaAgendaGoogle({
    async transportar() {
      return new Response(null, { status: 401 });
    },
    async comAcesso(_titular, _conta, usar) {
      await usar("acesso-sintetico");
      return true;
    },
  });
  await expect(
    conector.executar(
      {
        ...base,
        mudancas: [{ campo: "description", antes: "hmac-anterior", depois: "Texto novo" }],
      },
      new AbortController().signal,
    ),
  ).rejects.toThrow("Credencial do Google recusada.");
});
