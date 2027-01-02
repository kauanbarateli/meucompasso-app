/** Sonda da revisão do MC26-01 (886b7da9). Copiar para apps/web/tests/. Vermelha antes do conserto. */
import { createHash } from "node:crypto";
import { criarPropostas } from "@app/assistente/servidor";
import { contaComRevogacaoDeAgente } from "@app/conta/servidor";
import { criarServidorDeAgentes } from "@app/servidor/agentes";
import { criarApi } from "@app/servidor/api";
import { criarIdentidade, type Identidade, type Sessao } from "@app/servidor/identidade";
import { abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { OPCOES_DOS_CLIENTES } from "../servidor/aplicativos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

const CLIENTE = "agente-claude-code";
const RETORNO = "http://localhost:43000/callback";
const RECURSO = `${ORIGEM}/api/mcp`;

const propostas = criarPropostas({ modulos: MODULOS });
const modulos = MODULOS.map((modulo) =>
  modulo.id === "conta" ? contaComRevogacaoDeAgente(propostas.cancelarPropostasDoCliente) : modulo,
);

let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos });
});
afterAll(() => ambiente?.fechar());

type Pessoa = Awaited<ReturnType<typeof ambiente.pessoa>>;

async function conectar(pessoa: Pessoa, capacidades: readonly string[]) {
  const porta = criarIdentidade({
    conexoes: ambiente.banco.conexoes,
    segredo: ambiente.fontes.chave,
    origem: ORIGEM,
    ...OPCOES_DOS_CLIENTES,
  });
  const parametros = new URLSearchParams({
    response_type: "code",
    client_id: CLIENTE,
    redirect_uri: RETORNO,
    scope: "offline_access",
    state: "estado-sintetico",
    code_challenge: createHash("sha256").update("v".repeat(64)).digest("base64url"),
    code_challenge_method: "S256",
  });
  const autorizacao = await porta.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/authorize?${parametros}`, {
      headers: { cookie: pessoa.cookie },
    }),
    ambiente.relogio.agora(),
  );
  const pagina = new URL(autorizacao.headers.get("location") ?? "", ORIGEM);
  const texto = await (
    await porta.tratarAceite(new Request(pagina, { headers: { cookie: pessoa.cookie } }))
  ).text();
  const assinatura = texto.match(/name="permissoes_assinatura" value="([a-f0-9]+)"/)?.[1] ?? "";
  const aceite = await porta.tratarAceite(
    new Request(pagina, {
      method: "POST",
      headers: { cookie: pessoa.cookie, origin: ORIGEM },
      body: new URLSearchParams([
        ["aceitar", "sim"],
        ["permissoes_assinatura", assinatura],
        ...capacidades.map((nome): [string, string] => ["capacidade", nome]),
      ]),
    }),
  );
  const codigo = new URL(aceite.headers.get("location") ?? "").searchParams.get("code") ?? "";
  const resposta = await porta.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: CLIENTE,
        grant_type: "authorization_code",
        code: codigo,
        redirect_uri: RETORNO,
        code_verifier: "v".repeat(64),
      }),
    }),
    ambiente.relogio.agora(),
  );
  expect(resposta.status).toBe(200);
  return { porta, acesso: String((await resposta.json()).access_token) };
}

function ligar(
  { porta, acesso }: Awaited<ReturnType<typeof conectar>>,
  opcoes: {
    aceitesExigidos?: Record<string, number>;
    depoisDaSessao?: () => Promise<unknown>;
  } = {},
) {
  const fontes = {
    ...ambiente.fontes,
    ...(opcoes.aceitesExigidos && { aceitesExigidos: opcoes.aceitesExigidos }),
  };
  const sessaoDe: Identidade["sessaoDe"] = async (...pedido) => {
    const sessao = await porta.sessaoDe(...pedido);
    await opcoes.depoisDaSessao?.();
    return sessao;
  };
  const tratar = criarServidorDeAgentes({
    ...fontes,
    identidade: { sessaoDe },
    apiDaSessao: (sessao: Sessao) =>
      criarApi({ ...fontes, sessoes: { sessaoDe: async () => sessao } }),
    propostas,
    exige: modulos.filter(({ id }) => id === "assistente"),
  });
  return (method: string, params?: object) =>
    tratar(
      new Request(RECURSO, {
        method: "POST",
        headers: { authorization: `Bearer ${acesso}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    );
}

it("com texto novo por aceitar, a lista responde e diz o motivo, sem estourar", async () => {
  const pessoa = await ambiente.pessoa();
  const pedir = ligar(await conectar(pessoa, ["tarefas.ler"]), {
    aceitesExigidos: { termos: 999 },
  });
  const resposta = await pedir("tools/list");
  expect(resposta.status).toBeLessThan(500);
  expect(await resposta.text()).toContain("aceit");
});

it("título com metade de um emoji não estoura com o texto dentro do erro do banco", async () => {
  const pessoa = await ambiente.pessoa();
  const pedir = ligar(await conectar(pessoa, ["tarefas.propor"]));
  const feito = await pedir("tools/call", {
    name: "propor_tarefas_criar",
    arguments: { titulo: "Consulta sigilosa \ud83d" },
  }).then(
    (resposta) => ({ status: resposta.status, vazou: "" }),
    (erro: { where?: string }) => ({ status: 500, vazou: erro.where ?? "" }),
  );
  expect(feito.vazou).not.toContain("sigilosa");
  expect(feito.status).toBeLessThan(500);
});

it("proposta que estava a caminho na hora da revogação não fica esperando", async () => {
  const pessoa = await ambiente.pessoa();
  // A revogação entra depois de a sessão ser lida e antes de a proposta ser gravada.
  const pedir = ligar(await conectar(pessoa, ["tarefas.propor"]), {
    depoisDaSessao: async () => {
      const revogado = await pessoa.comando("encerrarAgente", {
        changes: { client_id: { next: CLIENTE } },
      });
      expect(revogado.corpo.receipt.result).toBe("applied");
    },
  });
  await pedir("tools/call", {
    name: "propor_tarefas_criar",
    arguments: { titulo: "Tarefa atrasada" },
  });
  expect(
    await ambiente.comoAdmin(
      "SELECT title FROM assistant_proposals WHERE owner_id = $1 AND state = 'pendente'",
      [pessoa.titular],
    ),
  ).toEqual([]);
});
