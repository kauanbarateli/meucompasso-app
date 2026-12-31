import { expect, it, vi } from "vitest";
import { RecusaDoGmail } from "../google/gmail.ts";
import { decodificarCorpo, enderecos, transporteDoGmailDoGoogle } from "../google/gmail-api.ts";

/** Respostas sintéticas no formato da referência da API: Message, MessagePart e erros. */
const base64 = (texto: string, codigo: BufferEncoding = "utf8") =>
  Buffer.from(texto, codigo).toString("base64url");
const erro = (status: number, reason: string) =>
  Response.json(
    { error: { errors: [{ domain: "usageLimits", reason }], code: status, message: reason } },
    { status },
  );
const MENSAGEM = {
  id: "18f0a1",
  threadId: "18f000",
  internalDate: "1798675200000",
  payload: {
    mimeType: "multipart/mixed",
    headers: [
      { name: "Subject", value: "=?UTF-8?B?UmV1bmnDo28=?= de =?UTF-8?Q?sexta?=" },
      { name: "From", value: '"Silva, Ana" <ana@exemplo.invalid>' },
      { name: "To", value: "dona@exemplo.invalid, Outra <outra@exemplo.invalid>" },
      { name: "Message-ID", value: "<original@exemplo.invalid>" },
      { name: "References", value: "<primeira@exemplo.invalid> <segunda@exemplo.invalid>" },
    ],
    body: { size: 0 },
    parts: [
      {
        partId: "0",
        mimeType: "multipart/alternative",
        filename: "",
        body: { size: 0 },
        parts: [
          {
            partId: "0.0",
            mimeType: "text/plain",
            filename: "",
            headers: [{ name: "Content-Type", value: 'text/plain; charset="iso-8859-1"' }],
            body: { size: 6, data: base64("Até já", "latin1") },
          },
          {
            partId: "0.1",
            mimeType: "text/html",
            filename: "",
            body: { size: 10, data: base64("<b>Até</b>") },
          },
        ],
      },
      {
        partId: "1",
        mimeType: "application/pdf",
        filename: "plano.pdf",
        body: { attachmentId: "anexo-1", size: 2048 },
      },
    ],
  },
};
const VAZIO = { texto: "", remetente: "", depois: null, antes: null, comAnexo: false };
const sinal = () => new AbortController().signal;

function bancada(responder: (url: URL) => Response) {
  const pedidos: URL[] = [];
  const metodos = new Set<string>();
  const esperas: number[] = [];
  const transporte = transporteDoGmailDoGoogle(
    async (pedido) => {
      const url = new URL(pedido.url);
      pedidos.push(url);
      metodos.add(pedido.method);
      expect(url.origin).toBe("https://gmail.googleapis.com");
      expect(pedido.headers.get("authorization")).toBe("Bearer acesso-sintetico");
      return responder(url);
    },
    async (ms) => {
      esperas.push(ms);
    },
  );
  return { transporte, pedidos, metodos, esperas };
}

it("pesquisa uma página, com o que a pessoa escreveu entre aspas e o dia dela em segundos", async () => {
  const { transporte, pedidos, metodos } = bancada((url) =>
    url.pathname.endsWith("/messages")
      ? Response.json({ messages: [{ id: "18f0a1", threadId: "18f000" }], nextPageToken: "p2" })
      : Response.json(MENSAGEM),
  );

  const achadas = await transporte.procurar(
    "acesso-sintetico",
    {
      texto: 'plano" from:outro',
      remetente: "ana",
      depois: "2026-12-01",
      antes: "2026-12-31",
      comAnexo: true,
      limites: { desde: 1_796_094_000, ate: 1_798_772_400 },
    },
    sinal(),
  );

  expect(pedidos[0]?.searchParams.get("maxResults")).toBe("25");
  expect(pedidos[0]?.searchParams.get("q")).toBe(
    '"plano  from:outro" from:"ana" after:1796093999 before:1798772400 has:attachment',
  );
  // Uma página só: o `nextPageToken` não é seguido.
  expect(pedidos).toHaveLength(2);
  expect([...metodos]).toEqual(["GET"]);
  expect(achadas).toEqual([
    {
      id: "18f0a1",
      assunto: "Reunião de sexta",
      remetente: '"Silva, Ana" <ana@exemplo.invalid>',
      data: "2026-12-31T00:00:00.000Z",
      anexos: [
        {
          id: "anexo-1",
          nome: "plano.pdf",
          tipo: "application/pdf",
          tamanho: 2048,
          linkDoDrive: null,
        },
      ],
    },
  ]);
});

it("abre o texto na codificação declarada, não baixa anexo e traz o necessário para responder", async () => {
  const { transporte, pedidos } = bancada(() => Response.json(MENSAGEM));

  const aberta = await transporte.abrir("acesso-sintetico", "18f0a1", sinal());

  expect(aberta).toMatchObject({
    texto: "Até já",
    html: null,
    resposta: {
      conversa: "18f000",
      messageId: "<original@exemplo.invalid>",
      referencias: ["<primeira@exemplo.invalid>", "<segunda@exemplo.invalid>"],
      replyTo: [],
      from: "ana@exemplo.invalid",
      to: ["dona@exemplo.invalid", "outra@exemplo.invalid"],
      cc: [],
    },
  });
  expect(pedidos.map((url) => url.pathname)).toEqual(["/gmail/v1/users/me/messages/18f0a1"]);
});

it("o corpo que vem à parte é buscado só até o teto", async () => {
  const comCorpoAParte = (size: number) => ({
    ...MENSAGEM,
    payload: {
      mimeType: "text/plain",
      headers: [],
      body: { attachmentId: "corpo-1", size },
    },
  });
  for (const [size, esperado, buscas] of [
    [20, "corpo à parte", 2],
    [2_000_000, "O corpo desta mensagem é grande demais para mostrar aqui. Abra-a no Gmail.", 1],
  ] as const) {
    const { transporte, pedidos } = bancada((url) =>
      url.pathname.includes("/attachments/")
        ? Response.json({ size, data: base64("corpo à parte") })
        : Response.json(comCorpoAParte(size)),
    );

    const aberta = await transporte.abrir("acesso-sintetico", "18f0a1", sinal());

    expect(aberta?.texto).toBe(esperado);
    expect(pedidos).toHaveLength(buscas);
  }
});

it("a resposta maior que o teto mostra os cabeçalhos e avisa, sem guardar o resto", async () => {
  const { transporte } = bancada((url) =>
    url.searchParams.get("format") === "full"
      ? new Response("x".repeat(5_000_001))
      : Response.json({ ...MENSAGEM, payload: { headers: MENSAGEM.payload.headers } }),
  );

  const aberta = await transporte.abrir("acesso-sintetico", "18f0a1", sinal());

  expect(aberta?.assunto).toBe("Reunião de sexta");
  expect(aberta?.texto).toContain("grande demais");
});

it("o que não existe é nulo, e a credencial recusada ou sem permissão diz qual", async () => {
  const ausente = bancada(() => erro(404, "notFound"));
  expect(await ausente.transporte.abrir("acesso-sintetico", "18f0a1", sinal())).toBeNull();

  for (const [status, reason, motivo] of [
    [401, "authError", "reconectar"],
    [403, "insufficientPermissions", "sem_permissao"],
  ] as const) {
    const { transporte, pedidos } = bancada(() => erro(status, reason));

    await expect(transporte.procurar("acesso-sintetico", VAZIO, sinal())).rejects.toEqual(
      new RecusaDoGmail(motivo),
    );
    expect(pedidos).toHaveLength(1);
  }
});

it.each([
  [429, "rateLimitExceeded"],
  [403, "userRateLimitExceeded"],
  [403, "rateLimitExceeded"],
])("com %i %s espera e tenta de novo, e desiste na terceira", async (status, reason) => {
  let recusas = 1;
  const uma = bancada(() => (recusas-- > 0 ? erro(status, reason) : Response.json({})));
  expect(await uma.transporte.procurar("acesso-sintetico", VAZIO, sinal())).toEqual([]);
  expect(uma.esperas).toEqual([1_000]);

  const sempre = bancada(() => erro(status, reason));
  await expect(sempre.transporte.procurar("acesso-sintetico", VAZIO, sinal())).rejects.toThrow(
    "O Gmail pediu para esperar.",
  );
  expect(sempre.esperas).toEqual([1_000, 2_000]);
  expect(sempre.pedidos).toHaveLength(3);
});

it("o prazo vale para o pedido e para a espera", async () => {
  const controle = new AbortController();
  const transportar = vi.fn(async () => erro(429, "rateLimitExceeded"));
  const transporte = transporteDoGmailDoGoogle(transportar);
  const busca = transporte.procurar("acesso-sintetico", VAZIO, controle.signal);
  setTimeout(() => controle.abort(), 20);

  await expect(busca).rejects.toThrow();
  expect(transportar).toHaveBeenCalledTimes(1);
});

it("um cabeçalho hostil de 200 KB não segura o serviço", () => {
  const inicio = performance.now();

  expect(enderecos(`"${'\\"'.repeat(100_000)}`)).toEqual([]);
  expect(enderecos("<".repeat(200_000))).toEqual([]);
  expect(enderecos('ana@exemplo.invalid, "sem fecho <x@exemplo.invalid>')).toEqual([
    "ana@exemplo.invalid",
  ]);

  expect(performance.now() - inicio).toBeLessThan(1_000);
});

it("o corpo que já veio em UTF-8 não é relido pela codificação declarada", () => {
  const texto = "Até já, ção";

  expect(decodificarCorpo(Buffer.from(texto), "iso-8859-1")).toBe(texto);
  expect(decodificarCorpo(Buffer.from(texto, "latin1"), "iso-8859-1")).toBe(texto);
  expect(decodificarCorpo(Buffer.from(texto))).toBe(texto);
});

it("API não ativada no projeto não é falta de autorização", async () => {
  for (const corpo of [
    { error: { errors: [{ domain: "usageLimits", reason: "accessNotConfigured" }] } },
    { error: { status: "PERMISSION_DENIED", details: [{ reason: "SERVICE_DISABLED" }] } },
  ]) {
    const gmail = transporteDoGmailDoGoogle(async () => Response.json(corpo, { status: 403 }));

    await expect(
      gmail.procurar(
        "acesso-sintetico",
        { texto: "", remetente: "", depois: null, antes: null, comAnexo: false },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ motivo: "api_desativada" });
  }
});
