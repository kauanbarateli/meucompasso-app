import { criarApi } from "@app/servidor/api";
import { criarApiDeArquivos } from "@app/servidor/arquivos";
import type { Sessao } from "@app/servidor/identidade";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { type Ambiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { mac } from "./aparelhos-apoio.ts";
import { abrirAnotacoes, anotacoes, novaAnotacao } from "./apoio.ts";

let ambiente: Ambiente;
let pessoa: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
beforeEach(async () => {
  pessoa = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

async function enviar(comDepois: (atual: Sessao) => Sessao | null, demora: number) {
  const inicial = await ambiente.identidade.sessaoDe(
    new Request(ORIGEM, { headers: pessoa.cabecalhos }),
    ambiente.relogio.agora(),
  );
  if (!inicial) throw new Error("Sessão de teste ausente.");
  let chamadas = 0;
  let liberar!: () => void;
  let iniciou!: () => void;
  const iniciada = new Promise<void>((resolve) => {
    iniciou = resolve;
  });
  const fim = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  const fluxo = new ReadableStream<Uint8Array>({
    async start(controle) {
      controle.enqueue(
        new TextEncoder().encode(
          JSON.stringify(pessoa.envelope("criarAnotacao", novaAnotacao("texto sintético"))),
        ),
      );
      iniciou();
      await fim;
      controle.close();
    },
  });
  const api = criarApi({
    ...ambiente.fontes,
    sessoes: { sessaoDe: async () => (++chamadas === 1 ? inicial : comDepois(inicial)) },
  });
  const pedido = new Request(`${ORIGEM}/api/v1/comandos`, {
    method: "POST",
    headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
    body: fluxo,
    duplex: "half",
  } as RequestInit);
  const resposta = api.tratar(pedido);
  await iniciada;
  // Espera a primeira leitura da sessão antes de avançar o relógio.
  await vi.waitFor(() => expect(chamadas).toBe(1));
  ambiente.relogio.avancar(demora);
  liberar();
  return { resposta: await resposta, chamadas };
}

it.each(["aparelho encerrado", "sessão encerrada"])("recusa %s durante o corpo", async () => {
  const { resposta, chamadas } = await enviar(() => null, 1001);
  expect(resposta.status).toBe(401);
  expect(await resposta.json()).toMatchObject({ error: { code: "sem_sessao" } });
  expect(chamadas).toBe(2);
  expect(
    await ambiente.comoAdmin("SELECT id FROM test_notes WHERE owner_id = $1", [pessoa.titular]),
  ).toEqual([]);
});

it("aplica as permissões retiradas durante o corpo", async () => {
  const { resposta } = await enviar(
    (sessao) => ({ ...sessao, capacidades: new Set<string>() }),
    1001,
  );
  expect(resposta.status).toBe(403);
  expect(
    await ambiente.comoAdmin("SELECT id FROM test_notes WHERE owner_id = $1", [pessoa.titular]),
  ).toEqual([]);
});

it("mantém uma única consulta de sessão para o corpo rápido", async () => {
  const { resposta, chamadas } = await enviar(() => null, 1000);
  expect(resposta.status).toBe(200);
  expect(chamadas).toBe(1);
});

async function enviarReal(
  cabecalhos: Record<string, string>,
  caminho: string,
  corpo: object,
  durante: () => Promise<unknown>,
  fontes = ambiente.fontes,
) {
  let liberar!: () => void;
  const fim = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  const fluxo = new ReadableStream<Uint8Array>({
    async start(controle) {
      controle.enqueue(new TextEncoder().encode(JSON.stringify(corpo)));
      await fim;
      controle.close();
    },
  });
  let chamadas = 0;
  const api = criarApi({
    ...fontes,
    sessoes: {
      sessaoDe: async (pedido, agora, opcoes) => {
        const sessao = await ambiente.identidade.sessaoDe(pedido, agora, opcoes);
        chamadas++;
        return sessao;
      },
    },
  });
  const pedido = new Request(`${ORIGEM}${caminho}`, {
    method: "POST",
    headers: { ...cabecalhos, origin: ORIGEM, "content-type": "application/json" },
    body: fluxo,
    duplex: "half",
  } as RequestInit);
  const pendente = api.tratar(pedido);
  await vi.waitFor(() => expect(chamadas).toBe(1));
  await durante();
  ambiente.relogio.avancar(1001);
  liberar();
  return await pendente;
}

it("não grava quando o aparelho é realmente encerrado durante o envio", async () => {
  const entrada = await mac(ambiente).entrar(pessoa);
  const comando = anotacoes.comandos.criarAnotacao;
  if (!comando) throw new Error("Comando de teste ausente.");
  const fontes = {
    ...ambiente.fontes,
    modulos: ambiente.fontes.modulos.map((modulo) =>
      modulo.id === "anotacoes"
        ? {
            ...modulo,
            comandos: {
              ...modulo.comandos,
              criarAnotacao: { ...comando, capacidade: "anotacoes.ler" },
            },
          }
        : modulo,
    ),
  };
  const resposta = await enviarReal(
    { authorization: `Bearer ${entrada.acesso}` },
    "/api/v1/comandos",
    pessoa.envelope("criarAnotacao", novaAnotacao("texto sintético")),
    () => ambiente.identidade.aparelhos.encerrar(pessoa.titular, "app-mac", entrada.aparelho),
    fontes,
  );
  expect(resposta.status).toBe(401);
  expect(
    await ambiente.comoAdmin("SELECT id FROM test_notes WHERE owner_id = $1", [pessoa.titular]),
  ).toEqual([]);
});

it("não grava quando a sessão é realmente encerrada durante o envio", async () => {
  const resposta = await enviarReal(
    pessoa.cabecalhos,
    "/api/v1/comandos",
    pessoa.envelope("criarAnotacao", novaAnotacao("texto sintético")),
    () => ambiente.identidade.sair(new Request(ORIGEM, { headers: pessoa.cabecalhos })),
  );
  expect(resposta.status).toBe(401);
  expect(
    await ambiente.comoAdmin("SELECT id FROM test_notes WHERE owner_id = $1", [pessoa.titular]),
  ).toEqual([]);
});

it("não entrega a consulta quando a permissão real é retirada durante o envio", async () => {
  const entrada = await mac(ambiente).entrar(pessoa);
  const consulta = anotacoes.consultas.listaDeAnotacoes;
  if (!consulta) throw new Error("Consulta de teste ausente.");
  const fontes = {
    ...ambiente.fontes,
    modulos: ambiente.fontes.modulos.map((modulo) =>
      modulo.id === "anotacoes"
        ? {
            ...modulo,
            consultas: {
              ...modulo.consultas,
              listaDeAnotacoes: { ...consulta, entradaNoCorpo: true as const },
            },
          }
        : modulo,
    ),
  };
  const resposta = await enviarReal(
    { authorization: `Bearer ${entrada.acesso}` },
    "/api/v1/consultas/listaDeAnotacoes",
    {},
    () =>
      ambiente.comoAdmin("DELETE FROM identity.approved_client_capability WHERE owner_id = $1", [
        pessoa.titular,
      ]),
    fontes,
  );
  expect(resposta.status).toBe(403);
});

it.each([
  [
    "outro titular",
    (sessao: Sessao) => ({
      ...sessao,
      titular: "00000000-0000-7000-8000-000000000000" as Sessao["titular"],
    }),
  ],
  ["outro cliente", (sessao: Sessao) => ({ ...sessao, cliente: "outro-cliente" })],
])("recusa sessão renovada com %s", async (_nome, alterar) => {
  const { resposta } = await enviar(alterar, 1001);
  expect(resposta.status).toBe(401);
});

it.each([
  ["lote", "/api/v1/lote-de-consultas"],
  ["recebimento", "/api/v1/sync/recebimento"],
  ["operação privada", "/api/v1/privadas/inexistente"],
])("recusa %s após a sessão terminar durante o corpo", async (_nome, caminho) => {
  const resposta = await enviarReal(pessoa.cabecalhos, caminho, {}, () =>
    ambiente.identidade.sair(new Request(ORIGEM, { headers: pessoa.cabecalhos })),
  );
  expect(resposta.status).toBe(401);
  expect(await resposta.json()).toMatchObject({ error: { code: "sem_sessao" } });
});

it("devolve o identificador do recebimento ao perder a sessão durante o corpo", async () => {
  const resposta = await enviarReal(
    pessoa.cabecalhos,
    "/api/v1/sync/recebimento",
    { contract: "sync/v1", request_id: "pedido-sintetico", cursor: null },
    () => ambiente.identidade.sair(new Request(ORIGEM, { headers: pessoa.cabecalhos })),
  );
  expect(resposta.status).toBe(401);
  expect(await resposta.json()).toMatchObject({
    request_id: "pedido-sintetico",
    error: { code: "sem_sessao" },
  });
});

it("reconfere quando o relógio anda para trás durante o corpo", async () => {
  const { resposta, chamadas } = await enviar(() => null, -1);
  expect(resposta.status).toBe(401);
  expect(chamadas).toBe(2);
});

it("conta o tempo gasto desde a leitura inicial da sessão", async () => {
  const inicial = await ambiente.identidade.sessaoDe(
    new Request(ORIGEM, { headers: pessoa.cabecalhos }),
    ambiente.relogio.agora(),
  );
  if (!inicial) throw new Error("Sessão de teste ausente.");
  let chamadas = 0;
  const api = criarApi({
    ...ambiente.fontes,
    sessoes: {
      sessaoDe: async () => {
        chamadas++;
        if (chamadas === 1) {
          ambiente.relogio.avancar(1001);
          return inicial;
        }
        return null;
      },
    },
  });
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(pessoa.envelope("criarAnotacao", novaAnotacao("texto sintético"))),
    }),
  );
  expect(resposta.status).toBe(401);
  expect(chamadas).toBe(2);
});

it("arquivos recusa quando a sessão termina enquanto recebe o pedido", async () => {
  let iniciou!: () => void;
  let liberar!: () => void;
  const recebendo = new Promise<void>((resolve) => {
    iniciou = resolve;
  });
  const fim = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  const fluxo = new ReadableStream<Uint8Array>(
    {
      async pull(controle) {
        controle.enqueue(
          new TextEncoder().encode(JSON.stringify({ purpose: "sintetica", size: 1 })),
        );
        iniciou();
        await fim;
        controle.close();
      },
    },
    { highWaterMark: 0 },
  );
  const api = criarApiDeArquivos(ambiente.fontes);
  const pendente = api.tratar(
    new Request(`${ORIGEM}/api/v1/arquivos/pedir`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: fluxo,
      duplex: "half",
    } as RequestInit),
  );
  await recebendo;
  await ambiente.identidade.sair(new Request(ORIGEM, { headers: pessoa.cabecalhos }));
  ambiente.relogio.avancar(1001);
  liberar();
  const resposta = await pendente;
  expect(resposta.status).toBe(401);
  expect(await resposta.json()).toMatchObject({ error: { code: "sem_sessao" } });
});

it("arquivos inclui o tempo do aceite na releitura da sessão", async () => {
  const inicial = await ambiente.identidade.sessaoDe(
    new Request(ORIGEM, { headers: pessoa.cabecalhos }),
    ambiente.relogio.agora(),
  );
  if (!inicial) throw new Error("Sessão de teste ausente.");
  let chamadas = 0;
  const api = criarApiDeArquivos({
    ...ambiente.fontes,
    sessoes: { sessaoDe: async () => (++chamadas === 1 ? inicial : null) },
    conta: {
      ...ambiente.fontes.conta,
      ler: async (...args) => {
        ambiente.relogio.avancar(1001);
        return ambiente.fontes.conta.ler(...args);
      },
    },
  });
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/arquivos/pedir`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ purpose: "sintetica", size: 1 }),
    }),
  );
  expect(resposta.status).toBe(401);
  expect(chamadas).toBe(2);
});
