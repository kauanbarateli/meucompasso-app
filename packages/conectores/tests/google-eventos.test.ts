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
