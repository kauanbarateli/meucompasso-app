import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { criarConectorDeEnvioGmail } from "../google/envio-gmail.ts";
import { transporteDeEnvioGmailDoGoogle } from "../google/envio-gmail-api.ts";
import type { PedidoExterno } from "../operacao.ts";

/** Respostas sintéticas no formato da referência da API do Gmail. */
const sinal = () => new AbortController().signal;
const anexo = Buffer.from("conteúdo sintético do anexo");
const metadados = {
  id: "0198c3a0-0000-7000-8000-000000000001",
  versao: "0198c3a0-0000-7000-8000-000000000002",
  nome: 'relatório "final".pdf',
  tamanho: anexo.length,
  tipo: "application/pdf",
  sha256: createHash("sha256").update(anexo).digest("hex"),
};
const pedido = (extra: Record<string, string> = {}): PedidoExterno => ({
  chave: "a".repeat(43),
  tipo: "gmail.enviar",
  titular: "titular-a",
  conta: "conexao-a",
  alvo: "rascunho-a",
  versaoObservada: null,
  mudancas: Object.entries({
    para: '["destino@exemplo.invalid"]',
    cc: '["copia@exemplo.invalid"]',
    assunto: "Reunião de sexta às três: pauta e próximos passos do semestre",
    texto: "Primeira linha\nSegunda, com acento: até já",
    conversa: "18f000",
    referencia: "<anterior@exemplo.invalid>",
    ...extra,
  }).map(([campo, depois]) => ({ campo, antes: null, depois })),
});

function bancada(
  responder: (pedido: Request) => Response | Promise<Response>,
  endereco: string | null = "dona@Dominio-Sintetico.test",
) {
  const pedidos: { url: URL; metodo: string; tipo: string | null; corpo: string }[] = [];
  const permissoes: string[] = [];
  const transporte = transporteDeEnvioGmailDoGoogle(async (requisicao) => {
    expect(requisicao.headers.get("authorization")).toBe("Bearer acesso-sintetico");
    pedidos.push({
      url: new URL(requisicao.url),
      metodo: requisicao.method,
      tipo: requisicao.headers.get("content-type"),
      corpo: await requisicao.clone().text(),
    });
    return responder(requisicao);
  });
  const conector = criarConectorDeEnvioGmail({
    transporte,
    resolverAnexos: async () => [{ metadados, bytes: anexo }],
    enderecoDaConta: async () => endereco,
    async comAcesso(_titular, _conta, permissao, usar) {
      permissoes.push(permissao);
      await usar("acesso-sintetico");
      return true;
    },
  });
  return { conector, pedidos, permissoes };
}

const erro = (status: number, reason: string) =>
  Response.json({ error: { errors: [{ reason }], code: status, message: reason } }, { status });
const decodificar = (bloco: string) =>
  Buffer.from(bloco.replace(/\r\n/g, ""), "base64").toString("utf8");

it("um pedido só, por upload, com a conversa, os cabeçalhos legíveis e o anexo inteiro", async () => {
  const { conector, pedidos, permissoes } = bancada(() =>
    Response.json({ id: "18f001", threadId: "18f000", labelIds: ["SENT"] }),
  );

  expect(await conector.executar(pedido({ anexos: JSON.stringify([metadados]) }), sinal())).toEqual(
    { situacao: "feito" },
  );

  expect(permissoes).toEqual(["enviar_gmail"]);
  expect(pedidos).toHaveLength(1);
  const [envio] = pedidos;
  expect(envio?.metodo).toBe("POST");
  expect(envio?.url.href).toBe(
    "https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart",
  );
  expect(envio?.tipo).toMatch(/^multipart\/related; boundary=/);
  const corpo = envio?.corpo ?? "";
  expect(corpo).toContain('{"threadId":"18f000"}');
  expect(corpo).toContain("To: destino@exemplo.invalid\r\nCc: copia@exemplo.invalid\r\n");
  // O domínio é o da conta que envia; à esquerda, só o resumo da operação.
  expect(corpo).toContain(`Message-ID: <mc-${"a".repeat(43)}@dominio-sintetico.test>`);
  expect(corpo).toContain("In-Reply-To: <anterior@exemplo.invalid>");
  expect(corpo).not.toMatch(/^From:/m);
  // Só o anexo e o texto vão em base64; nenhuma linha do pedido passa do que o correio aceita.
  expect(Math.max(...corpo.split("\r\n").map((linha) => linha.length))).toBeLessThanOrEqual(998);
  const assunto = /Subject: (.*(?:\r\n .*)*)/.exec(corpo)?.[1] ?? "";
  expect(
    [...assunto.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map((m) => decodificar(m[1] ?? "")).join(""),
  ).toBe("Reunião de sexta às três: pauta e próximos passos do semestre");
  expect(corpo).toContain("filename*=UTF-8''relat%C3%B3rio%20%22final%22.pdf");
  expect(corpo).toContain(anexo.toString("base64"));
  expect(corpo).toContain(
    Buffer.from("Primeira linha\r\nSegunda, com acento: até já").toString("base64"),
  );
});

it("resposta perdida: não envia de novo, e a conferência procura pelo identificador", async () => {
  let achadas: object[] = [];
  const { conector, pedidos, permissoes } = bancada((requisicao) => {
    if (requisicao.method === "POST") throw new Error("Conexão caída depois do envio.");
    return Response.json(achadas.length ? { messages: achadas } : { resultSizeEstimate: 0 });
  });

  await expect(conector.executar(pedido(), sinal())).rejects.toThrow();
  expect(await conector.conferir(pedido(), sinal())).toEqual({ situacao: "nao_da_para_provar" });
  achadas = [{ id: "18f001", threadId: "18f000" }];
  expect(await conector.conferir(pedido(), sinal())).toEqual({ situacao: "encontrado" });

  expect(pedidos.filter(({ metodo }) => metodo === "POST")).toHaveLength(1);
  expect(pedidos.at(-1)?.url.searchParams.get("q")).toBe(
    `rfc822msgid:mc-${"a".repeat(43)}@dominio-sintetico.test`,
  );
  expect(permissoes).toEqual(["enviar_gmail", "consultar_gmail", "consultar_gmail"]);
});

it.each([
  [401, "authError", { situacao: "limite_de_uso", esperarSegundos: 60, semResposta: true }],
  [403, "insufficientPermissions", { situacao: "sem_permissao" }],
  [403, "userRateLimitExceeded", { situacao: "limite_de_uso", esperarSegundos: 60 }],
  [403, "dailyLimitExceeded", { situacao: "limite_de_uso", esperarSegundos: 60 }],
  [429, "rateLimitExceeded", { situacao: "limite_de_uso", esperarSegundos: 60 }],
  [400, "invalidArgument", { situacao: "nao_enviado", motivo: "mensagem_invalida" }],
] as const)("a recusa %i %s diz que nada saiu, sem repetir", async (status, reason, esperado) => {
  const { conector, pedidos } = bancada(() => erro(status, reason));

  expect(await conector.executar(pedido(), sinal())).toEqual(esperado);
  expect(pedidos).toHaveLength(1);
});

it.each([500, 502, 503])("com %i não se afirma nada, e não se repete", async (status) => {
  const { conector, pedidos } = bancada(() => erro(status, "backendError"));

  await expect(conector.executar(pedido(), sinal())).rejects.toThrow();
  expect(pedidos).toHaveLength(1);
});

it("sem o endereço da conta, o identificador fica por conta do Gmail", async () => {
  for (const endereco of [null, "Conta Google"]) {
    const { conector, pedidos } = bancada(() => Response.json({ id: "18f001" }), endereco);

    await conector.executar(pedido(), sinal());

    expect(pedidos[0]?.corpo).not.toContain("Message-ID:");
  }
});

const CHAMADO = Date.parse("2026-12-27T12:00:00Z");
const base64 = (texto: string) => Buffer.from(texto).toString("base64url");
const simples = {
  mimeType: "text/plain",
  filename: "",
  headers: [{ name: "Content-Type", value: "text/plain; charset=UTF-8" }],
  body: { size: 40, data: base64("Primeira linha\r\nSegunda, com acento: até já\r\n") },
};
/** A mensagem enviada como o Gmail a devolve, com o identificador trocado. */
function enviada({
  cabecalhos = {} as Record<string, string>,
  partes = [simples] as object[],
  ...extra
}: {
  cabecalhos?: Record<string, string>;
  partes?: object[];
  threadId?: string;
  internalDate?: string;
} = {}) {
  const headers = {
    "Message-ID": "<trocado@mail.gmail.com>",
    To: "Destino <destino@exemplo.invalid>",
    Cc: "copia@exemplo.invalid",
    Subject: "Reunião de sexta às três: pauta e próximos passos do semestre",
    ...cabecalhos,
  };
  return {
    id: "18f001",
    threadId: "18f000",
    labelIds: ["SENT"],
    internalDate: String(CHAMADO + 2_000),
    payload: {
      mimeType: "multipart/mixed",
      headers: Object.entries(headers).map(([name, value]) => ({ name, value })),
      parts: partes,
    },
    ...extra,
  };
}
async function conferirCom(candidatas: ReturnType<typeof enviada>[], pagina: object = {}) {
  const { conector, pedidos } = bancada((requisicao) => {
    const url = new URL(requisicao.url);
    if (url.searchParams.get("q")?.startsWith("rfc822msgid:")) return Response.json({});
    if (url.pathname.endsWith("/messages"))
      return Response.json({ messages: candidatas.map((_, i) => ({ id: `m${i}` })), ...pagina });
    return Response.json(candidatas[Number(url.pathname.split("/").at(-1)?.slice(1))]);
  });
  const resultado = await conector.conferir(
    { ...pedido(), chamadoEm: new Date(CHAMADO).toISOString() },
    sinal(),
  );
  return { resultado: resultado.situacao, pedidos };
}

it("com o identificador trocado, a enviada igual e única na janela prova o envio", async () => {
  const { resultado, pedidos } = await conferirCom([enviada()]);

  expect(resultado).toBe("encontrado");
  expect(pedidos.every(({ metodo }) => metodo === "GET")).toBe(true);
  expect(pedidos[1]?.url.searchParams.get("q")).toBe(
    `in:sent to:destino@exemplo.invalid after:${CHAMADO / 1000 - 60} before:${CHAMADO / 1000 + 600}`,
  );
});

it.each([
  ["outro texto", [enviada({ partes: [{ ...simples, body: { data: base64("Outro") } }] })]],
  [
    "HTML junto, como a tela do Gmail manda",
    [enviada({ partes: [simples, { mimeType: "text/html", filename: "", body: {} }] })],
  ],
  [
    "um anexo a mais",
    [
      enviada({
        partes: [simples, { mimeType: "application/pdf", filename: "a.pdf", body: { size: 1 } }],
      }),
    ],
  ],
  [
    "outro destinatário junto",
    [enviada({ cabecalhos: { To: "destino@exemplo.invalid, x@y.test" } })],
  ],
  ["cópia oculta", [enviada({ cabecalhos: { Bcc: "x@y.test" } })]],
  ["outro assunto", [enviada({ cabecalhos: { Subject: "Re: outra coisa" } })]],
  ["outra conversa", [enviada({ threadId: "18f999" })]],
  ["antes da chamada", [enviada({ internalDate: String(CHAMADO - 120_000) })]],
  ["muito depois", [enviada({ internalDate: String(CHAMADO + 900_000) })]],
  ["de outra operação nossa", [enviada({ cabecalhos: { "Message-ID": "<mc-outra@d.test>" } })]],
  ["duas iguais", [enviada(), enviada()]],
  ["nenhuma", []],
])("fica por conferir com %s", async (_caso, candidatas) => {
  expect((await conferirCom(candidatas)).resultado).toBe("nao_da_para_provar");
});

it("com mais candidatas do que cabem, não afirma que achou", async () => {
  expect((await conferirCom([enviada()], { nextPageToken: "2" })).resultado).toBe(
    "nao_da_para_provar",
  );
});

it("assunto que parece palavra codificada vai codificado, e chega como foi confirmado", async () => {
  const assunto = "Sobre =?UTF-8?B?b3V0cm8=?= coisa";
  const { conector, pedidos } = bancada(() => Response.json({ id: "18f001" }));

  await conector.executar(pedido({ assunto }), sinal());

  const linha = /Subject: (.*(?:\r\n .*)*)/.exec(pedidos[0]?.corpo ?? "")?.[1] ?? "";
  expect(linha).not.toContain("b3V0cm8");
  expect(
    linha
      .split("\r\n ")
      .map((palavra) => decodificar(palavra.replace(/^=\?UTF-8\?B\?|\?=$/g, "")))
      .join(""),
  ).toBe(assunto);
});

it("um texto enviado cheio de linhas vazias não segura a conferência", async () => {
  const data = base64(`${"\n".repeat(200_000)}fim`);
  const inicio = performance.now();

  const { resultado } = await conferirCom([enviada({ partes: [{ ...simples, body: { data } }] })]);

  expect(resultado).toBe("nao_da_para_provar");
  expect(performance.now() - inicio).toBeLessThan(2_000);
});
