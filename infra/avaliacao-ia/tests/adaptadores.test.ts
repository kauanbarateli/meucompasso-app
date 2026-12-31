import { strict as assert } from "node:assert";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "vitest";
import { chamar } from "../adaptadores.ts";

for (const fornecedor of ["openai", "anthropic"]) {
  test(`${fornecedor} usa protocolo documentado em servidor local`, async () => {
    const recebido: {
      valor?: {
        url: string | undefined;
        headers: IncomingHttpHeaders;
        corpo: {
          model: string;
          store?: boolean;
          text?: { format: { type: string; strict: boolean } };
          output_config?: { format: { type: string } };
          inference_geo?: string;
        };
      };
    } = {};
    const servidor = createServer(async (req, res) => {
      let corpo = "";
      for await (const parte of req) corpo += parte;
      recebido.valor = { url: req.url, headers: req.headers, corpo: JSON.parse(corpo) };
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify(
          fornecedor === "openai"
            ? {
                status: "completed",
                output: [
                  { type: "message", content: [{ type: "output_text", text: '{"tarefas":[]}' }] },
                ],
                usage: { input_tokens: 12, output_tokens: 4 },
              }
            : {
                stop_reason: "end_turn",
                content: [{ type: "text", text: '{"tarefas":[]}' }],
                usage: { input_tokens: 12, output_tokens: 4 },
              },
        ),
      );
    });
    await new Promise((ok) => servidor.listen(0, "127.0.0.1", () => ok(undefined)));
    const endereco = servidor.address();
    assert.ok(endereco && typeof endereco !== "string");
    try {
      const resultado = await chamar({
        fornecedor,
        modelo: "modelo-teste",
        texto: "fala sintética",
        chave: "chave-falsa",
        url: `http://127.0.0.1:${endereco.port}`,
        maxSaida: 100,
      });
      assert.equal(resultado.texto, '{"tarefas":[]}');
      assert.equal(resultado.entrada, 12);
      assert.ok(recebido.valor);
      assert.equal(recebido.valor.corpo.model, "modelo-teste");
      const formato =
        fornecedor === "openai"
          ? recebido.valor.corpo.text?.format
          : recebido.valor.corpo.output_config?.format;
      assert.equal(formato?.type, "json_schema");
      // O preço da conta é o global; o padrão da conta do fornecedor poderia custar 10% a mais.
      if (fornecedor === "anthropic") assert.equal(recebido.valor.corpo.inference_geo, "global");
      assert.equal(recebido.valor.url, fornecedor === "openai" ? "/v1/responses" : "/v1/messages");
      if (fornecedor === "openai") assert.equal(recebido.valor.corpo.store, false);
      else assert.equal(recebido.valor.headers["anthropic-version"], "2026-10-21");
    } finally {
      await new Promise((ok) => servidor.close(() => ok(undefined)));
    }
  });
}

test("redirecionamento não leva a chave a outro endereço", async () => {
  const desviados: IncomingHttpHeaders[] = [];
  const outro = createServer((req, res) => {
    desviados.push(req.headers);
    res.end("{}");
  });
  await new Promise((ok) => outro.listen(0, "127.0.0.1", () => ok(undefined)));
  const porta = (outro.address() as AddressInfo).port;
  const origem = createServer((_req, res) => {
    res.writeHead(307, { location: `http://127.0.0.1:${porta}/` }).end();
  });
  await new Promise((ok) => origem.listen(0, "127.0.0.1", () => ok(undefined)));
  const de = (origem.address() as AddressInfo).port;
  try {
    await assert.rejects(() =>
      chamar({
        fornecedor: "anthropic",
        modelo: "modelo-teste",
        texto: "fala sintética",
        chave: "chave-falsa",
        url: `http://127.0.0.1:${de}`,
        maxSaida: 100,
      }),
    );
    assert.equal(desviados.length, 0);
  } finally {
    await new Promise((ok) => origem.close(() => ok(undefined)));
    await new Promise((ok) => outro.close(() => ok(undefined)));
  }
});
