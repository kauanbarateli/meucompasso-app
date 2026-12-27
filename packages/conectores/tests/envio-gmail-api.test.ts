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

function bancada(responder: (pedido: Request) => Response | Promise<Response>) {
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
  expect(corpo).toContain(`Message-ID: <mc-${"a".repeat(43)}@exemplo.invalid>`);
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
    `rfc822msgid:mc-${"a".repeat(43)}@exemplo.invalid`,
  );
  expect(permissoes).toEqual(["enviar_gmail", "consultar_gmail", "consultar_gmail"]);
});

it.each([
  [401, "authError", { situacao: "sem_permissao" }],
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
