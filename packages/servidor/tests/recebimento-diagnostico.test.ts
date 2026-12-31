import { instante } from "@app/base/tempo";
import { describe, expect, it, vi } from "vitest";
import { criarRecebimentoDeDiagnostico } from "../diagnostico.ts";

const ID = "00000000-0000-7000-8000-000000000001";
const ORIGEM = "https://exemplo.invalid";
const corpo = { code: "falha_interface", screen: "tarefas" };
const agora = instante("2026-12-26T14:00:00.000Z");

const pedido = (dado: unknown, headers?: Record<string, string>) =>
  new Request(`${ORIGEM}/api/operacao/diagnostico`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGEM, ...headers },
    body: JSON.stringify(dado),
  });

function cenario() {
  const registrar = vi.fn();
  const origemDaRede = vi.fn<(pedido: Request) => string | null>(() => null);
  const atender = criarRecebimentoDeDiagnostico({
    registrar,
    origem: ORIGEM,
    telas: { tarefas: "tarefas" },
    origemDaRede,
    relogio: { agora: () => agora },
    gerarId: () => ID,
  });
  return { registrar, atender, origemDaRede };
}

describe("recebe erros da interface", () => {
  it("aceita valores fixos e gera o código do pedido no servidor", async () => {
    const { registrar, atender } = cenario();
    const resposta = await atender(pedido(corpo));
    expect(resposta.status).toBe(202);
    expect(await resposta.json()).toEqual({ request_id: ID });
    expect(registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        evento: "interface",
        codigo: "falha_interface",
        modulo: "tarefas",
        request_id: ID,
      }),
    );
  });

  it("recusa campos extras, valores fora da lista e corpo grande", async () => {
    const { registrar, atender } = cenario();
    expect((await atender(pedido({ ...corpo, request_id: ID }))).status).toBe(400);
    expect((await atender(pedido({ ...corpo, code: "MARCADOR" }))).status).toBe(400);
    expect((await atender(pedido({ ...corpo, screen: "MARCADOR".repeat(150) }))).status).toBe(413);
    expect(registrar).not.toHaveBeenCalled();
  });

  it("limita a origem sem conta mesmo quando forja cabeçalhos de rede", async () => {
    const { registrar, atender, origemDaRede } = cenario();
    const respostas = await Promise.all(
      Array.from({ length: 25 }, (_, n) =>
        atender(pedido(corpo, { "x-forwarded-for": `192.0.2.${n}` })),
      ),
    );
    expect(respostas.filter(({ status }) => status === 429)).toHaveLength(1);
    expect(registrar).toHaveBeenCalledTimes(24);
    origemDaRede.mockReturnValue("outra-origem-confirmada");
    expect((await atender(pedido(corpo))).status).toBe(202);
  });
});

it.each(["rascunho_criado", "rascunho_retomado", "rascunho_descartado"])(
  "aceita só o código fixo de %s, sem texto nem identificador",
  async (code) => {
    const { registrar, atender } = cenario();
    expect((await atender(pedido({ code, screen: "tarefas" }))).status).toBe(202);
    expect(registrar).toHaveBeenCalledWith(expect.objectContaining({ codigo: code, contagem: 1 }));
    expect((await atender(pedido({ code, screen: "tarefas", texto: "sintético" }))).status).toBe(
      400,
    );
  },
);

it("recusa a 121ª tentativa do minuto mesmo distribuída entre origens verificadas", async () => {
  const registrar = vi.fn();
  let momento = agora;
  const atender = criarRecebimentoDeDiagnostico({
    registrar,
    origem: ORIGEM,
    telas: { tarefas: "tarefas" },
    origemDaRede: (requisicao) => requisicao.headers.get("x-origem-sintetica"),
    relogio: { agora: () => momento },
    gerarId: () => ID,
  });
  for (let n = 0; n < 120; n++) {
    const resposta = await atender(
      pedido(corpo, { "x-origem-sintetica": `origem-${Math.floor(n / 24)}` }),
    );
    expect(resposta.status).toBe(202);
  }
  expect((await atender(pedido(corpo, { "x-origem-sintetica": "sexta-origem" }))).status).toBe(429);
  expect(registrar).toHaveBeenCalledTimes(120);
  expect(atender.contadores().recusados).toBe(1);
  momento = instante("2026-12-26T14:01:00.000Z");
  expect((await atender(pedido(corpo, { "x-origem-sintetica": "sexta-origem" }))).status).toBe(202);
});
