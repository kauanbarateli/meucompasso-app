import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { listarCalendariosDoGoogle } from "../google/calendarios.ts";
import { criarGoogleSimulado } from "../google/simulador.ts";

it("lê todas as páginas com a credencial no cabeçalho e devolve os nomes que a pessoa vê", async () => {
  const transportar = vi
    .fn<(pedido: Request) => Promise<Response>>()
    .mockResolvedValueOnce(
      Response.json({
        items: [{ id: "agenda-pessoal", summary: "Pessoal", summaryOverride: "Minha agenda" }],
        nextPageToken: "segunda-pagina",
      }),
    )
    .mockResolvedValueOnce(Response.json({ items: [{ id: "agenda-do-time", summary: "Time" }] }));

  await expect(
    listarCalendariosDoGoogle({
      acesso: "acesso-sintetico",
      sinal: new AbortController().signal,
      transportar,
    }),
  ).resolves.toEqual([
    { id: "agenda-pessoal", nome: "Minha agenda" },
    { id: "agenda-do-time", nome: "Time" },
  ]);

  const pedidos = transportar.mock.calls.map(([pedido]) => pedido);
  expect(pedidos.map(({ url }) => url)).toEqual([
    "https://www.googleapis.com/calendar/v3/users/me/calendarList",
    "https://www.googleapis.com/calendar/v3/users/me/calendarList?pageToken=segunda-pagina",
  ]);
  for (const pedido of pedidos) {
    expect(pedido.headers.get("authorization")).toBe("Bearer acesso-sintetico");
    expect(pedido.redirect).toBe("error");
  }
});

it("uma falha da segunda página não entrega uma lista incompleta nem propaga valores sensíveis", async () => {
  const transportar = vi
    .fn<(pedido: Request) => Promise<Response>>()
    .mockResolvedValueOnce(
      Response.json({
        items: [{ id: "agenda-1", summary: "Nome sintético do calendário" }],
        nextPageToken: "continuacao",
      }),
    )
    .mockRejectedValueOnce(
      new Error("acesso-sintetico pessoa@exemplo.invalid Nome sintético do calendário"),
    );

  await expect(
    listarCalendariosDoGoogle({
      acesso: "acesso-sintetico",
      sinal: new AbortController().signal,
      transportar,
    }),
  ).rejects.toEqual(new Error("Não foi possível consultar os calendários do Google."));
});

it("uma página repetida interrompe a leitura antes de repetir o mesmo pedido", async () => {
  const transportar = vi.fn(async (_pedido: Request) =>
    Response.json({ nextPageToken: "pagina-repetida" }),
  );

  await expect(
    listarCalendariosDoGoogle({
      acesso: "acesso-sintetico",
      sinal: new AbortController().signal,
      transportar,
    }),
  ).rejects.toThrow("Não foi possível consultar os calendários do Google.");
  expect(transportar).toHaveBeenCalledTimes(2);
});

it("o simulador respeita o que a conta concedeu até a expiração ou a revogação", async () => {
  const simulado = criarGoogleSimulado({
    endereco: "https://google.simulado.invalid/consentimento",
    calendarios: (id) => [{ id: `agenda-de-${id}`, nome: "Minha agenda" }],
  });
  const sinal = new AbortController().signal;
  const verificador = "verificador-sintetico-exclusivo-deste-ensaio";
  const retorno = "https://app.exemplo.invalid/conexoes/retorno";
  const escopo = "https://www.googleapis.com/auth/calendar.calendarlist.readonly";
  const escopos = ["openid", "email", escopo];
  const conta = { id: "pessoa-sintetica", rotulo: "pessoa@exemplo.invalid" };
  const autorizar = async (concedidos: string[], identidade = conta) => {
    const endereco = simulado.enderecoDeAutorizacao({
      estado: "estado-sintetico",
      desafio: createHash("sha256").update(verificador).digest("base64url"),
      retorno,
      escopos,
    });
    const volta = new URL(simulado.decidir(endereco, { conta: identidade, escopos: concedidos }));
    const codigo = volta.searchParams.get("code");
    if (!codigo) throw new Error("O simulador não emitiu o código do ensaio.");
    const concessao = await simulado.trocar({ codigo, verificador, retorno }, sinal);
    if (concessao.situacao !== "concedido") throw new Error("Faltou a concessão do ensaio.");
    return concessao;
  };
  const listar = (acesso: string) =>
    listarCalendariosDoGoogle({ acesso, sinal, transportar: simulado.transportar });

  const parcial = await autorizar(["openid", "email"]);
  await expect(listar(parcial.acesso)).rejects.toThrow("Não foi possível consultar");
  const completa = await autorizar(escopos);
  await expect(listar(completa.acesso)).resolves.toEqual([
    { id: "agenda-de-pessoa-sintetica", nome: "Minha agenda" },
  ]);

  if (!completa.renovacao) throw new Error("O simulador não emitiu a renovação do ensaio.");
  const renovada = await simulado.renovar(completa.renovacao, sinal);
  if (renovada.situacao !== "renovado") throw new Error("A renovação do ensaio falhou.");
  await expect(listar(renovada.acesso)).resolves.toHaveLength(1);
  simulado.perder(conta.id, "expirada");
  await expect(listar(renovada.acesso)).rejects.toThrow("Não foi possível consultar");

  const reconectada = await autorizar(escopos);
  const mesmaConta = await autorizar(escopos);
  const outraConta = await autorizar(escopos, {
    id: "outra-identidade",
    rotulo: "outra@exemplo.invalid",
  });
  await simulado.revogar(reconectada, sinal);
  await expect(listar(reconectada.acesso)).rejects.toThrow("Não foi possível consultar");
  await expect(listar(mesmaConta.acesso)).rejects.toThrow("Não foi possível consultar");
  await expect(listar(outraConta.acesso)).resolves.toEqual([
    { id: "agenda-de-outra-identidade", nome: "Minha agenda" },
  ]);
});

it("conserva os calendários com nome e substitui só o nome ausente", async () => {
  const transportar = vi.fn(async () =>
    Response.json({
      items: [{ id: "um", summary: "Agenda" }, { id: "dois" }, { id: "tres", summary: "  " }],
    }),
  );
  await expect(
    listarCalendariosDoGoogle({
      acesso: "acesso-sintetico",
      sinal: new AbortController().signal,
      transportar,
    }),
  ).resolves.toEqual([
    { id: "um", nome: "Agenda" },
    { id: "dois", nome: "Calendário sem nome" },
    { id: "tres", nome: "Calendário sem nome" },
  ]);
});

it("marca como própria apenas a agenda cujo papel é owner", async () => {
  const transportar = vi.fn(async () =>
    Response.json({
      items: [
        { id: "propria", summary: "Minha", accessRole: "owner" },
        { id: "compartilhada", summary: "Outra", accessRole: "writer" },
        { id: "ignorada", summary: "Sem dado" },
      ],
    }),
  );
  await expect(
    listarCalendariosDoGoogle({
      acesso: "sintetico",
      sinal: new AbortController().signal,
      transportar,
    }),
  ).resolves.toEqual([
    { id: "propria", nome: "Minha", propria: true },
    { id: "compartilhada", nome: "Outra", propria: false },
    { id: "ignorada", nome: "Sem dado" },
  ]);
});
