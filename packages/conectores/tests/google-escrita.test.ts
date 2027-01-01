import { expect, it, vi } from "vitest";
import { criarConectorDaAgendaGoogle } from "../google/escrita.ts";
import type { PedidoExterno } from "../operacao.ts";

const pedido: PedidoExterno = {
  chave: "chave-sintetica",
  tipo: "agenda.editar",
  titular: "titular-a",
  conta: "conexao-a",
  alvo: JSON.stringify({ calendario: "agenda-a", evento: "evento-a", avisar: false }),
  versaoObservada: '"versao-1"',
  mudancas: [
    { campo: "start", antes: "2026-12-30T10:00:00-03:00", depois: "2026-12-30T11:00:00-03:00" },
    { campo: "end", antes: "2026-12-30T11:00:00-03:00", depois: "2026-12-30T12:00:00-03:00" },
  ],
};
function bancada(etag = '"versao-1"') {
  const escritas: { url: string; metodo: string; etag: string | null; corpo: unknown }[] = [];
  const transportar = vi.fn(async (requisicao: Request) => {
    const url = new URL(requisicao.url);
    if (url.pathname.includes("/users/me/calendarList/"))
      return Response.json({ accessRole: "owner" });
    if (requisicao.method === "GET")
      return Response.json({
        id: "evento-a",
        etag,
        organizer: { self: true },
        attendeesOmitted: true,
        start: { dateTime: "2026-12-30T10:00:00-03:00" },
        end: { dateTime: "2026-12-30T11:00:00-03:00" },
        attendees: [{ email: "pessoa@exemplo.invalid" }],
        recurrence: ["RRULE:FREQ=WEEKLY"],
        conferenceData: { id: "reuniao" },
        attachments: [{ fileId: "arquivo" }],
      });
    escritas.push({
      url: requisicao.url,
      metodo: requisicao.method,
      etag: requisicao.headers.get("if-match"),
      corpo: await requisicao.json(),
    });
    return Response.json({ id: "evento-a" });
  });
  const conector = criarConectorDaAgendaGoogle({
    transportar,
    async comAcesso(titular, conta, usar) {
      if (titular !== "titular-a" || conta !== "conexao-a") return false;
      await usar("acesso-sintetico");
      return true;
    },
  });
  return { conector, transportar, escritas };
}
it("muda só o horário com etag, sem reenviar convidados, repetição, reunião ou anexos", async () => {
  const { conector, escritas } = bancada();
  await expect(conector.executar(pedido, new AbortController().signal)).resolves.toEqual({
    situacao: "feito",
  });
  expect(escritas).toHaveLength(1);
  expect(escritas[0]).toMatchObject({
    metodo: "PATCH",
    etag: '"versao-1"',
    corpo: {
      start: { dateTime: "2026-12-30T11:00:00-03:00" },
      end: { dateTime: "2026-12-30T12:00:00-03:00" },
    },
  });
  expect(
    new URL(escritas[0]?.url ?? "https://invalido.invalid").searchParams.get("sendUpdates"),
  ).toBe("none");
  expect(JSON.stringify(escritas)).not.toMatch(/attendees|recurrence|conferenceData|attachments/);
});
it("mudança concorrente devolve a versão nova sem gravar", async () => {
  const { conector, escritas } = bancada('"versao-2"');
  await expect(conector.executar(pedido, new AbortController().signal)).resolves.toMatchObject({
    situacao: "versao_mudou",
    versao: '"versao-2"',
  });
  expect(escritas).toEqual([]);
});
it("não usa a conexão de outra conta e não afirma prova de uma resposta perdida", async () => {
  const { conector, transportar, escritas } = bancada();
  await expect(
    conector.executar({ ...pedido, titular: "titular-b" }, new AbortController().signal),
  ).resolves.toEqual({ situacao: "sem_permissao" });
  expect(transportar).not.toHaveBeenCalled();
  await expect(conector.conferir(pedido, new AbortController().signal)).resolves.toEqual({
    situacao: "nao_da_para_provar",
  });
  expect(escritas).toEqual([]);
});

it("uma ocorrência editada no simulador não altera outra e conserva a lista incompleta", async () => {
  const { createHash } = await import("node:crypto");
  const { criarGoogleSimulado } = await import("../google/simulador.ts");
  const simulador = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [{ id: "agenda-a", nome: "Própria", propria: true }],
    eventos: () => [
      {
        id: "evento-a",
        etag: '"versao-1"',
        organizer: { self: true },
        attendeesOmitted: true,
        start: { dateTime: "2026-12-30T10:00:00-03:00" },
        end: { dateTime: "2026-12-30T11:00:00-03:00" },
        attendees: [{ email: "sintetico@exemplo.invalid" }],
        recurrence: ["RRULE:FREQ=WEEKLY"],
      },
      {
        id: "evento-b",
        etag: '"versao-b"',
        organizer: { self: true },
        start: { date: "2027-01-06" },
        end: { date: "2027-01-07" },
      },
    ],
  });
  const verificador = "verificador-sintetico";
  const retorno = "https://app.exemplo.invalid/retorno";
  const inicio = simulador.enderecoDeAutorizacao({
    estado: "estado",
    desafio: createHash("sha256").update(verificador).digest("base64url"),
    retorno,
    escopos: [
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
      "https://www.googleapis.com/auth/calendar.events.readonly",
      "https://www.googleapis.com/auth/calendar.events.owned",
    ],
  });
  const volta = new URL(simulador.decidir(inicio, { conta: { id: "conta-a", rotulo: "Conta A" } }));
  const codigo = volta.searchParams.get("code");
  if (!codigo) throw new Error("Faltou autorização sintética.");
  const concessao = await simulador.trocar(
    { codigo, verificador, retorno },
    new AbortController().signal,
  );
  if (concessao.situacao !== "concedido") throw new Error("Faltou concessão sintética.");
  const conector = criarConectorDaAgendaGoogle({
    transportar: simulador.transportar,
    async comAcesso(titular, conta, usar) {
      if (titular !== "titular-a" || conta !== "conexao-a") return false;
      await usar(concessao.acesso);
      return true;
    },
  });
  expect(await conector.executar(pedido, new AbortController().signal)).toEqual({
    situacao: "feito",
  });
  expect(simulador.eventosAtuais("conta-a", "agenda-a")).toMatchObject([
    {
      id: "evento-a",
      attendeesOmitted: true,
      attendees: [{ email: "sintetico@exemplo.invalid" }],
      recurrence: ["RRULE:FREQ=WEEKLY"],
      start: { dateTime: "2026-12-30T11:00:00-03:00" },
    },
    { id: "evento-b", etag: '"versao-b"', start: { date: "2027-01-06" } },
  ]);
  expect(
    simulador.eventosAtuais("conta-b", "agenda-a").find((item) => item.id === "evento-a"),
  ).toMatchObject({ start: { dateTime: "2026-12-30T10:00:00-03:00" } });
});

it("não edita uma agenda compartilhada nem um evento sem autorização do organizador", async () => {
  for (const caso of ["agenda", "evento"]) {
    const transportar = vi.fn(async (requisicao: Request) => {
      if (requisicao.method !== "GET") throw new Error("Não deveria gravar.");
      if (new URL(requisicao.url).pathname.includes("/calendarList/"))
        return Response.json({ accessRole: caso === "agenda" ? "writer" : "owner" });
      return Response.json({
        etag: '"versao-1"',
        organizer: { self: false },
        guestsCanModify: false,
      });
    });
    const conector = criarConectorDaAgendaGoogle({
      transportar,
      async comAcesso(_titular, _conta, usar) {
        await usar("sintetico");
        return true;
      },
    });
    expect(await conector.executar(pedido, new AbortController().signal)).toEqual({
      situacao: "sem_permissao",
    });
    expect(transportar.mock.calls.every(([requisicao]) => requisicao.method === "GET")).toBe(true);
  }
});

it("uma resposta perdida na criação conserva o identificador e não envia de novo ao conferir", async () => {
  const escritas: string[] = [];
  const transportar = vi.fn(async (requisicao: Request) => {
    if (requisicao.method === "GET") return Response.json({ accessRole: "owner" });
    const corpo = (await requisicao.json()) as { id: string };
    escritas.push(corpo.id);
    throw new Error("Resposta sintética perdida.");
  });
  const conector = criarConectorDaAgendaGoogle({
    transportar,
    async comAcesso(_titular, _conta, usar) {
      await usar("sintetico");
      return true;
    },
  });
  const criar: PedidoExterno = {
    ...pedido,
    tipo: "agenda.criar",
    versaoObservada: null,
    alvo: JSON.stringify({ calendario: "agenda-a", evento: "abcdef012345", avisar: false }),
    mudancas: [
      { campo: "title", antes: null, depois: "Encontro" },
      { campo: "start", antes: null, depois: "2026-12-30T11:00:00-03:00" },
      { campo: "end", antes: null, depois: "2026-12-30T12:00:00-03:00" },
    ],
  };
  await expect(conector.executar(criar, new AbortController().signal)).rejects.toThrow();
  expect(await conector.conferir(criar, new AbortController().signal)).toEqual({
    situacao: "nao_da_para_provar",
  });
  expect(escritas).toEqual(["abcdef012345"]);
});

it("confere descrição nova após resposta perdida sem guardar ou devolver a anterior", async () => {
  const anterior = "descrição anterior sintética";
  const nova = "descrição nova sintética";
  const transportar = vi.fn(async (requisicao: Request) => {
    const url = new URL(requisicao.url);
    if (url.pathname.includes("/calendarList/")) return Response.json({ accessRole: "owner" });
    if (requisicao.method === "GET")
      return Response.json({
        etag: '"versao-2"',
        organizer: { self: true },
        description: anterior,
        start: { date: "2026-12-30" },
        end: { date: "2026-12-31" },
      });
    throw new Error("A versão mudou; não pode escrever.");
  });
  const conector = criarConectorDaAgendaGoogle({
    transportar,
    resumirDescricao: (_titular, _conta, _alvo, texto) =>
      texto === anterior ? "hmac-anterior" : "hmac-outro",
    async comAcesso(_titular, _conta, usar) {
      await usar("sintetico");
      return true;
    },
  });
  const alteracao: PedidoExterno = {
    ...pedido,
    mudancas: [{ campo: "description", antes: "hmac-anterior", depois: nova }],
  };
  const resultado = await conector.executar(alteracao, new AbortController().signal);
  expect(resultado).toEqual({
    situacao: "versao_mudou",
    versao: '"versao-2"',
    atual: { description: "hmac-anterior" },
  });
  expect(JSON.stringify(resultado)).not.toContain(anterior);
  expect(await conector.conferir(alteracao, new AbortController().signal)).toEqual({
    situacao: "nao_da_para_provar",
  });
});

it("compara a descrição escolhida com a origem para comprovar a resposta perdida", async () => {
  const transportar = vi.fn(async () => Response.json({ description: "texto novo sintético" }));
  const conector = criarConectorDaAgendaGoogle({
    transportar,
    async comAcesso(_titular, _conta, usar) {
      await usar("sintetico");
      return true;
    },
  });
  const alteracao: PedidoExterno = {
    ...pedido,
    mudancas: [{ campo: "description", antes: "hmac-anterior", depois: "texto novo sintético" }],
  };
  expect(await conector.conferir(alteracao, new AbortController().signal)).toEqual({
    situacao: "encontrado",
  });
});

/** O corpo de erro no formato do guia de erros da Agenda. */
const erroDoGoogle = (code: number, reason: string, domain = "usageLimits") =>
  Response.json(
    { error: { errors: [{ domain, reason, message: reason }], code, message: reason } },
    { status: code },
  );

async function responder(passo: "agenda" | "evento" | "escrita", recusa: () => Response) {
  const escritas: string[] = [];
  const conector = criarConectorDaAgendaGoogle({
    async transportar(requisicao: Request) {
      const agenda = new URL(requisicao.url).pathname.includes("/calendarList/");
      if (agenda) return passo === "agenda" ? recusa() : Response.json({ accessRole: "owner" });
      if (requisicao.method === "GET")
        return passo === "evento"
          ? recusa()
          : Response.json({
              etag: '"versao-1"',
              organizer: { self: true },
              start: { dateTime: "2026-12-30T10:00:00-03:00" },
              end: { dateTime: "2026-12-30T11:00:00-03:00" },
            });
      escritas.push(requisicao.method);
      return recusa();
    },
    async comAcesso(_titular, _conta, usar) {
      await usar("sintetico");
      return true;
    },
  });
  const resposta = await conector.executar(pedido, new AbortController().signal);
  return { resposta, escritas };
}

it.each(["agenda", "evento", "escrita"] as const)(
  "o limite de uso na chamada de %s pede espera, com 403 ou 429",
  async (passo) => {
    for (const [code, reason] of [
      [403, "rateLimitExceeded"],
      [403, "userRateLimitExceeded"],
      [403, "quotaExceeded"],
      [403, "dailyLimitExceeded"],
      [429, "rateLimitExceeded"],
    ] as const) {
      const { resposta, escritas } = await responder(passo, () => erroDoGoogle(code, reason));

      expect(resposta, `${code} ${reason}`).toEqual({
        situacao: "limite_de_uso",
        esperarSegundos: 60,
      });
      expect(escritas).toHaveLength(passo === "escrita" ? 1 : 0);
    }
  },
);

it.each(["agenda", "evento", "escrita"] as const)(
  "o 403 sem motivo de limite na chamada de %s continua sendo falta de permissão",
  async (passo) => {
    const { resposta } = await responder(passo, () =>
      erroDoGoogle(403, "forbiddenForNonOrganizer", "calendar"),
    );

    expect(resposta).toEqual({ situacao: "sem_permissao" });
  },
);

it.each(["agenda", "evento"] as const)(
  "falha ao ler %s acontece antes de gravar, e não deixa a operação incerta",
  async (passo) => {
    const falhas = [
      () => new Response(null, { status: 500 }),
      () => new Response(null, { status: 503 }),
      () => {
        throw new Error("Rede sintética caída.");
      },
    ];
    for (const falha of falhas) {
      const { resposta, escritas } = await responder(passo, falha);

      expect(resposta).toEqual({
        situacao: "limite_de_uso",
        esperarSegundos: 60,
        semResposta: true,
      });
      expect(escritas).toEqual([]);
    }
  },
);

it.each(["agenda", "evento"] as const)(
  "resposta boa e quebrada ao ler %s não deixa a operação incerta",
  async (passo) => {
    for (const corpo of ["{quebrado", "[]", ""]) {
      const { resposta, escritas } = await responder(passo, () => new Response(corpo));

      expect(resposta, corpo).toEqual({
        situacao: "limite_de_uso",
        esperarSegundos: 60,
        semResposta: true,
      });
      expect(escritas).toEqual([]);
    }
  },
);

it.each(["agenda", "evento"] as const)(
  "401 ao ler %s fica em dúvida: renovar resolve, e o texto da proposta não se apaga",
  async (passo) => {
    await expect(responder(passo, () => new Response(null, { status: 401 }))).rejects.toThrow(
      "Credencial do Google recusada.",
    );
  },
);
