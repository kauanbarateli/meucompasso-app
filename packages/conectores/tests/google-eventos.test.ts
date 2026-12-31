import { expect, it, vi } from "vitest";
import { listarEventosDoGoogle } from "../google/eventos.ts";

const pedido = {
  acesso: "acesso-sintetico",
  calendario: "calendario-sintetico",
  desde: "2025-01-01T00:00:00.000Z",
  sinal: new AbortController().signal,
};

it("só entrega o cursor depois de obter todas as páginas, preservando dias e exceções", async () => {
  const transportar = vi
    .fn<(pedido: Request) => Promise<Response>>()
    .mockResolvedValueOnce(
      Response.json({
        items: [
          {
            id: "dia",
            status: "confirmed",
            start: { date: "2026-01-01" },
            end: { date: "2026-01-02" },
          },
        ],
        nextPageToken: "pagina-2",
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        items: [
          {
            id: "excecao",
            status: "cancelled",
            recurringEventId: "serie",
            originalStartTime: {
              dateTime: "2026-01-01T09:00:00-03:00",
              timeZone: "America/Sao_Paulo",
            },
          },
        ],
        nextSyncToken: "cursor-final",
      }),
    );
  const resultado = await listarEventosDoGoogle({ ...pedido, cursor: null, transportar });
  expect(resultado).toMatchObject({
    situacao: "lida",
    cursor: "cursor-final",
    eventos: [
      { id: "dia", inicio: { dia: "2026-01-01", instante: null } },
      {
        id: "excecao",
        cancelado: true,
        serie: "serie",
        inicioOriginal: { fuso: "America/Sao_Paulo" },
      },
    ],
  });
  expect(transportar).toHaveBeenCalledTimes(2);
});

it("não entrega cursor nem conteúdo parcial quando uma página falha", async () => {
  const transportar = vi
    .fn<(pedido: Request) => Promise<Response>>()
    .mockResolvedValueOnce(Response.json({ items: [], nextPageToken: "pagina-2" }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(
    listarEventosDoGoogle({ ...pedido, cursor: "cursor-anterior", transportar }),
  ).rejects.toThrow("Não foi possível consultar os eventos do Google.");
});

it("avisa que o cursor venceu sem misturar com falhas passageiras", async () => {
  const transportar = vi.fn(async () => new Response(null, { status: 410 }));
  await expect(
    listarEventosDoGoogle({ ...pedido, cursor: "cursor-vencido", transportar }),
  ).resolves.toEqual({ situacao: "cursor_vencido" });
});

it("consulta só a primeira ocorrência depois do limite e não confunde erro com vazio", async () => {
  const { proximaOcorrenciaDoGoogle } = await import("../google/eventos.ts");
  const transportar = vi
    .fn<(pedido: Request) => Promise<Response>>()
    .mockResolvedValueOnce(Response.json({ items: [{ end: { date: "2026-02-01" } }] }))
    .mockResolvedValueOnce(Response.json({ items: [] }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  const opcoes = { ...pedido, serie: "serie-sintetica", transportar };
  await expect(proximaOcorrenciaDoGoogle(opcoes)).resolves.toEqual({
    dia: "2026-02-01",
    instante: null,
    fuso: null,
  });
  const primeira = transportar.mock.calls[0]?.[0];
  expect(new URL(primeira?.url ?? "https://invalido.invalid").searchParams.get("maxResults")).toBe(
    "1",
  );
  await expect(proximaOcorrenciaDoGoogle(opcoes)).resolves.toBeNull();
  await expect(proximaOcorrenciaDoGoogle(opcoes)).rejects.toThrow(
    "Não foi possível consultar as ocorrências do Google.",
  );
});

it("não toma uma página vazia com continuação como ausência de ocorrência", async () => {
  const { proximaOcorrenciaDoGoogle } = await import("../google/eventos.ts");
  const transportar = vi
    .fn<(pedido: Request) => Promise<Response>>()
    .mockResolvedValueOnce(Response.json({ items: [], nextPageToken: "seguinte" }))
    .mockResolvedValueOnce(Response.json({ items: [{ end: { date: "2026-02-01" } }] }));
  await expect(
    proximaOcorrenciaDoGoogle({ ...pedido, serie: "serie", transportar }),
  ).resolves.toMatchObject({ dia: "2026-02-01" });
  expect(transportar).toHaveBeenCalledTimes(2);
});

it("guarda somente os campos necessários de convidados e aceita só links seguros", async () => {
  const transportar = vi.fn(async () =>
    Response.json({
      items: [
        {
          id: "evento-sintetico",
          iCalUID: "convite-sintetico",
          location: "Sala sintética",
          start: { date: "2026-10-01" },
          end: { date: "2026-10-02" },
          originalStartTime: { date: "2026-09-30" },
          attendeesOmitted: true,
          attendees: [
            { resource: true, displayName: "Sala sintética", email: "sala@exemplo.invalid" },
            {
              resource: true,
              displayName: "Equipamento sintético",
              email: "equipamento@exemplo.invalid",
            },
            {
              self: true,
              email: "proprio@exemplo.invalid",
              responseStatus: "accepted",
              comment: "privado",
            },
            {
              displayName: "Pessoa sintética",
              email: "pessoa@exemplo.invalid",
              responseStatus: "tentative",
              comment: "não guardar",
            },
          ],
          hangoutLink: "https://nome:senha@reuniao.exemplo.invalid/sala",
          conferenceData: {
            entryPoints: [{ entryPointType: "video", uri: "https://reuniao.exemplo.invalid/sala" }],
          },
        },
      ],
      nextSyncToken: "cursor",
    }),
  );
  const resultado = await listarEventosDoGoogle({ ...pedido, cursor: null, transportar });
  expect(resultado).toMatchObject({
    situacao: "lida",
    eventos: [
      {
        icalUid: "convite-sintetico",
        inicioOriginal: { dia: "2026-09-30" },
        local: "Sala sintética · Equipamento sintético",
        minhaResposta: "accepted",
        participantesIncompletos: true,
        participantes: [
          { nome: "Pessoa sintética", endereco: "pessoa@exemplo.invalid", resposta: "tentative" },
        ],
        link: "https://reuniao.exemplo.invalid/sala",
      },
    ],
  });
  expect(JSON.stringify(resultado)).not.toContain("sala@exemplo.invalid");
  expect(JSON.stringify(resultado)).not.toContain("equipamento@exemplo.invalid");
  expect(JSON.stringify(resultado)).not.toContain("não guardar");
  expect(JSON.stringify(resultado)).not.toContain("proprio@exemplo.invalid");
  expect(JSON.stringify(resultado)).not.toContain("nome:senha");
});

it("lê a versão e as permissões sem guardar a descrição recebida", async () => {
  const transportar = vi.fn(async () =>
    Response.json({
      items: [
        {
          id: "evento-sintetico",
          etag: '"v1"',
          organizer: { self: true },
          guestsCanModify: false,
          description: "Texto particular que não entra na cópia",
          start: { date: "2026-10-01" },
          end: { date: "2026-10-02" },
        },
      ],
      nextSyncToken: "cursor",
    }),
  );
  const resultado = await listarEventosDoGoogle({ ...pedido, cursor: null, transportar });
  expect(resultado).toMatchObject({
    eventos: [{ versao: '"v1"', organiza: true, convidadosPodemMudar: false }],
  });
  expect(JSON.stringify(resultado)).not.toContain("Texto particular");
});
