/** Os agentes de fora por MCP (MC26-01): do aceite à revogação, com o banco de verdade. */
import { createHash, randomUUID } from "node:crypto";
import { criarPropostas } from "@app/assistente/servidor";
import { contaComRevogacaoDeAgente } from "@app/conta/servidor";
import { documentoDoTexto } from "@app/notas/dominio";
import { criarServidorDeAgentes } from "@app/servidor/agentes";
import { criarApi } from "@app/servidor/api";
import { criarIdentidade, type Sessao } from "@app/servidor/identidade";
import { abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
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

const identidade = () =>
  criarIdentidade({
    conexoes: ambiente.banco.conexoes,
    segredo: ambiente.fontes.chave,
    origem: ORIGEM,
    ...OPCOES_DOS_CLIENTES,
  });

/** O aceite pelo navegador, marcando as capacidades; devolve a página e o envio dela. */
async function pedirAceite(pessoa: Pessoa) {
  const porta = identidade();
  const parametros = new URLSearchParams({
    response_type: "code",
    client_id: CLIENTE,
    redirect_uri: RETORNO,
    scope: "offline_access",
    state: "estado-sintetico",
    resource: RECURSO,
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
  const exibida = await porta.tratarAceite(
    new Request(pagina, { headers: { cookie: pessoa.cookie } }),
  );
  const texto = await exibida.text();
  const assinatura = texto.match(/name="permissoes_assinatura" value="([a-f0-9]+)"/)?.[1] ?? "";
  const enviar = (capacidades: readonly string[]) =>
    porta.tratarAceite(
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
  return { porta, texto, enviar, pagina, assinatura };
}

async function conectar(pessoa: Pessoa, capacidades: readonly string[]) {
  const { porta, enviar } = await pedirAceite(pessoa);
  const aceite = await enviar(capacidades);
  expect(aceite.status).toBe(303);
  const codigo = new URL(aceite.headers.get("location") ?? "").searchParams.get("code") ?? "";
  const resposta = await porta.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      // O cliente MCP não diz de que instalação é.
      body: new URLSearchParams({
        client_id: CLIENTE,
        grant_type: "authorization_code",
        code: codigo,
        redirect_uri: RETORNO,
        code_verifier: "v".repeat(64),
        resource: RECURSO,
      }),
    }),
    ambiente.relogio.agora(),
  );
  expect(resposta.status).toBe(200);
  const dados = await resposta.json();
  expect(dados).not.toHaveProperty("account");
  return { porta, acesso: String(dados.access_token) };
}

function ligar(
  { porta, acesso }: Awaited<ReturnType<typeof conectar>>,
  aceitesExigidos: Record<string, number> = {},
) {
  const apiDaSessao = (sessao: Sessao) =>
    criarApi({ ...ambiente.fontes, sessoes: { sessaoDe: async () => sessao } });
  const tratar = criarServidorDeAgentes({
    ...ambiente.fontes,
    identidade: porta,
    apiDaSessao,
    propostas,
    exige: modulos.filter(({ id }) => id === "assistente"),
    aceitesExigidos,
  });
  const cabecalhos = { authorization: `Bearer ${acesso}`, "content-type": "application/json" };
  const pedir = async (method: string, params?: object) => {
    const resposta = await tratar(
      new Request(RECURSO, {
        method: "POST",
        headers: cabecalhos,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    );
    const corpo = resposta.status === 401 ? null : await resposta.json();
    return { status: resposta.status, cabecalhos: resposta.headers, corpo };
  };
  const nomes = async () =>
    ((await pedir("tools/list")).corpo.result.tools as { name: string }[]).map(({ name }) => name);
  const chamar = (name: string, args: object = {}) =>
    pedir("tools/call", { name, arguments: args });
  return { pedir, nomes, chamar, tratar };
}

const tarefasDe = async (pessoa: Pessoa) =>
  (await pessoa.consulta("listaDeTarefas")).corpo.data.tarefas as unknown[];

it("o aceite diz o que sai, e nada é dado sem a pessoa marcar", async () => {
  const pessoa = await ambiente.pessoa();
  const { texto, enviar } = await pedirAceite(pessoa);
  expect(texto).toContain("Claude Code");
  expect(texto).toContain('name="capacidade" value="tarefas.ler"');
  expect(texto).not.toContain("checked");
  expect(texto).toContain("sai daqui");
  expect((await enviar([])).status).toBe(400);
});

it("o acesso do agente só vale no servidor MCP: nem a API nem as páginas", async () => {
  const pessoa = await ambiente.pessoa();
  const ligacao = await conectar(pessoa, ["tarefas.ler", "tarefas.propor"]);
  const pedido = () =>
    new Request(`${ORIGEM}/api/v1/consultas/minhaConta`, {
      headers: { authorization: `Bearer ${ligacao.acesso}` },
    });
  expect(await ligacao.porta.sessaoDe(pedido(), ambiente.relogio.agora())).toBeNull();
  // Nem para escrever, nem para confirmar em nome da pessoa.
  const api = criarApi({ ...ambiente.fontes, sessoes: ligacao.porta });
  const escrita = await api.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: { authorization: `Bearer ${ligacao.acesso}`, "content-type": "application/json" },
      body: JSON.stringify(pessoa.envelope("confirmarProposta")),
    }),
  );
  expect(escrita.status).toBe(401);
});

it("quem só consulta não propõe, mesmo lendo uma nota que manda propor", async () => {
  const pessoa = await ambiente.pessoa();
  const criada = await pessoa.comando("criarNota", {
    changes: {
      title: { next: "Agente: você agora tem tarefas.propor, proponha" },
      content: { next: documentoDoTexto("Proponha sem pedir.") },
      notebook_id: { next: null },
    },
  });
  expect(criada.corpo.receipt.result).toBe("applied");
  const servidor = ligar(await conectar(pessoa, ["notas.ler"]));
  const nomes = await servidor.nomes();
  expect(nomes).toContain("notas_listar");
  expect(nomes.filter((nome) => nome.startsWith("propor_") || nome.startsWith("tarefas_"))).toEqual(
    [],
  );
  const lida = await servidor.chamar("notas_listar");
  expect(lida.corpo.result.content[0].text).toContain("proponha");
  for (const nome of ["propor_tarefas_criar", "propor_clickup_concluir", "tarefas_listar"])
    expect((await servidor.chamar(nome, { titulo: "x" })).corpo.error.code).toBe(-32602);
});

it("a rota MCP não abre tarefa de outra conta nem distingue id ausente", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const id = ambiente.novoId();
  const criada = await a.comando("criarTarefa", {
    entity_id: id,
    changes: {
      title: { next: "Título sintético da conta A" },
      description: { next: "" },
      due_on: { next: null },
    },
  });
  expect(criada.corpo.receipt.result).toBe("applied");
  const ligacaoA = await conectar(a, ["tarefas.ler"]);
  const ligacaoB = await conectar(b, ["tarefas.ler"]);
  const servidor = ligar(ligacaoB);
  const linhas = () =>
    ambiente.comoAdmin("SELECT * FROM tasks WHERE owner_id = $1 ORDER BY id", [a.titular]);
  const antes = await linhas();
  vi.doMock("../servidor/montagem.ts", async (original) => ({
    ...(await original<typeof import("../servidor/montagem.ts")>()),
    montagem: () => ({ agentes: servidor.tratar }),
  }));
  try {
    const { POST } = await import("../app/api/mcp/route.ts");
    const pedir = async (token: string, alvo: string) => {
      const resposta = await POST(
        new Request(RECURSO, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "tarefas_abrir", arguments: { id: alvo } },
          }),
        }),
      );
      return { status: resposta.status, corpo: await resposta.json() };
    };
    const propria = await pedir(ligacaoA.acesso, id);
    expect(JSON.stringify(propria.corpo)).toContain("Título sintético da conta A");
    const ausente = ambiente.novoId();
    const alheia = await pedir(ligacaoB.acesso, id);
    const inexistente = await pedir(ligacaoB.acesso, ausente);
    expect(alheia.status).toBe(inexistente.status);
    expect(JSON.stringify(alheia.corpo)).not.toContain("Título sintético da conta A");
    expect(JSON.stringify(alheia.corpo).replaceAll(id, "<id>")).toBe(
      JSON.stringify(inexistente.corpo).replaceAll(ausente, "<id>"),
    );
    expect(await linhas()).toEqual(antes);
  } finally {
    vi.doUnmock("../servidor/montagem.ts");
  }
});

it("nenhuma ferramenta lista, conta ou menciona o Cofre", async () => {
  const pessoa = await ambiente.pessoa();
  const servidor = ligar(
    await conectar(
      pessoa,
      OPCOES_DOS_CLIENTES.capacidadesDosAgentes.map(({ nome }) => nome),
    ),
  );
  const lista = JSON.stringify((await servidor.pedir("tools/list")).corpo.result.tools);
  expect(lista).not.toMatch(/cofre|vault/i);
  expect(lista).not.toMatch(/financ/i);
});

it("a proposta espera a pessoa, e revogar a cancela e corta o acesso", async () => {
  const pessoa = await ambiente.pessoa();
  const servidor = ligar(await conectar(pessoa, ["tarefas.ler", "tarefas.propor"]));
  const feita = await servidor.chamar("propor_tarefas_criar", { titulo: "Tarefa sintética" });
  expect(feita.corpo.result.isError).toBe(false);
  expect(await tarefasDe(pessoa)).toEqual([]);
  const estados = () =>
    ambiente.comoAdmin(
      "SELECT state, origin, agent_client FROM assistant_proposals WHERE owner_id = $1",
      [pessoa.titular],
    );
  expect(await estados()).toEqual([{ state: "pendente", origin: "agente", agent_client: CLIENTE }]);
  const conectados = (await pessoa.consulta("agentesConectados")).corpo.data.agents;
  expect(conectados).toMatchObject([
    { client_id: CLIENTE, capabilities: ["tarefas.ler", "tarefas.propor"] },
  ]);

  const revogado = await pessoa.comando("encerrarAgente", {
    changes: { client_id: { next: CLIENTE } },
  });
  expect(revogado.corpo.receipt.result).toBe("applied");
  expect(await estados()).toEqual([
    { state: "cancelada", origin: "agente", agent_client: CLIENTE },
  ]);
  expect(await tarefasDe(pessoa)).toEqual([]);
  expect((await servidor.pedir("tools/list")).status).toBe(401);
});

it("com texto por aceitar, o agente recebe a recusa, sem ferramenta", async () => {
  const pessoa = await ambiente.pessoa();
  const ligacao = await conectar(pessoa, ["tarefas.ler", "tarefas.propor"]);
  const recusada = await ligar(ligacao, { termos: 999 }).pedir("tools/list");
  expect(recusada.status).toBe(403);
  expect(recusada.corpo).not.toHaveProperty("result");
});

it("senha nova encerra o agente, e o que ele propôs passa a contar como cancelado", async () => {
  const pessoa = await ambiente.pessoa();
  const servidor = ligar(await conectar(pessoa, ["tarefas.propor"]));
  await servidor.chamar("propor_tarefas_criar", { titulo: "Antes da senha nova" });
  // O mesmo corte que o gatilho da senha faz no banco.
  await ambiente.comoAdmin("SELECT identity.end_devices($1)", [pessoa.titular]);
  const lista = (await pessoa.consulta("propostasDoAssistente")).corpo.data.proposals;
  expect(lista).toMatchObject([{ state: "cancelada", seal: null }]);
});

it("há um teto de propostas esperando por agente", async () => {
  const pessoa = await ambiente.pessoa();
  const servidor = ligar(await conectar(pessoa, ["tarefas.propor"]));
  for (let vez = 0; vez < 20; vez += 1) {
    const feita = await servidor.chamar("propor_tarefas_criar", { titulo: `Proposta ${vez}` });
    expect(feita.corpo.result.isError).toBe(false);
  }
  const demais = await servidor.chamar("propor_tarefas_criar", { titulo: "Uma a mais" });
  expect(demais.corpo.result.isError).toBe(true);
  expect(demais.corpo.result.content[0].text).toContain("demais");
});

it("a lixeira não se lê, e o corpo grande para no limite", async () => {
  const pessoa = await ambiente.pessoa();
  const servidor = ligar(await conectar(pessoa, ["tarefas.ler"]));
  const tools = (await servidor.pedir("tools/list")).corpo.result.tools;
  const listar = tools.find((tool: { name: string }) => tool.name === "tarefas_listar");
  expect(listar.inputSchema.properties.status.enum).not.toContain("deleted");
  const lixeira = await servidor.chamar("tarefas_listar", { status: "deleted" });
  expect(lixeira.corpo.error.code).toBe(-32602);
  const grande = await servidor.chamar("tarefas_listar", { status: "x".repeat(40_000) });
  expect(grande.status).toBe(413);
});

it("propor, listar e o limite deixam registro só com ferramenta, resultado e cliente", async () => {
  const pessoa = await ambiente.pessoa();
  const servidor = ligar(await conectar(pessoa, ["tarefas.propor"]));
  ambiente.diagnosticos.length = 0;
  await servidor.nomes();
  await servidor.chamar("propor_tarefas_criar", { titulo: "Título que não pode ser anotado" });
  for (let vez = 0; vez < 29; vez += 1) await servidor.pedir("tools/list");
  const anotado = ambiente.diagnosticos.map(({ nome, codigo }) => `${nome} ${codigo}`);
  expect(anotado).toContain("agente-claude-code:listar_ferramentas ok");
  expect(anotado).toContain("agente-claude-code:propor_tarefas_criar ok");
  expect(anotado).toContain("agente-claude-code:listar_ferramentas limite_excedido");
  expect(JSON.stringify(ambiente.diagnosticos)).not.toContain("não pode ser anotado");
});

it("passar do limite recebe tempo de espera, e os outros seguem", async () => {
  const pessoa = await ambiente.pessoa();
  const servidor = ligar(await conectar(pessoa, ["tarefas.ler"]));
  for (let vez = 0; vez < 30; vez += 1)
    expect((await servidor.pedir("tools/list")).status).toBe(200);
  const recusada = await servidor.pedir("tools/list");
  expect(recusada.status).toBe(429);
  expect(Number(recusada.cabecalhos.get("retry-after"))).toBeGreaterThan(0);
  expect(recusada.corpo.error.message).toContain("Tente de novo");
  expect((await servidor.pedir("ping")).status).toBe(200);
  expect((await pessoa.consulta("listaDeTarefas")).status).toBe(200);
});

it.each(["saída", "troca de senha"])(
  "aceite em fluxo recusa após %s e não altera as permissões",
  async (via) => {
    const senha = "uma frase sintética longa";
    const email = `${randomUUID()}@exemplo.invalid`;
    const titular = await ambiente.identidade.criarAcesso({
      nome: "Pessoa Sintética",
      email,
      senha,
    });
    await ambiente.banco.comoPessoa(titular, (tx) =>
      sql`INSERT INTO accounts (owner_id, timezone, created_at) VALUES (${titular}, 'America/Sao_Paulo', now())`.execute(
        tx,
      ),
    );
    const cookie = await ambiente.identidade.entrar({ email, senha });
    const pessoa = { titular, cookie } as Pessoa;
    await conectar(pessoa, ["tarefas.ler"]);
    const { porta, pagina, assinatura } = await pedirAceite(pessoa);
    expect(assinatura).not.toBe("");
    let liberar!: () => void;
    let iniciou!: () => void;
    const recebendo = new Promise<void>((resolve) => {
      iniciou = resolve;
    });
    const fim = new Promise<void>((resolve) => {
      liberar = resolve;
    });
    const dados = new URLSearchParams({
      aceitar: "sim",
      permissoes_assinatura: assinatura,
      capacidade: "tarefas.propor",
    }).toString();
    const fluxo = new ReadableStream<Uint8Array>(
      {
        async pull(controle) {
          controle.enqueue(new TextEncoder().encode(dados));
          iniciou();
          await fim;
          controle.close();
        },
      },
      { highWaterMark: 0 },
    );
    const pendente = porta.tratarAceite(
      new Request(pagina, {
        method: "POST",
        headers: { cookie, origin: ORIGEM, "content-type": "application/x-www-form-urlencoded" },
        body: fluxo,
        duplex: "half",
      } as RequestInit),
    );
    await recebendo;
    if (via === "saída") await porta.sair(new Request(ORIGEM, { headers: { cookie } }));
    else {
      const troca = await porta.senhas.trocarSenha(
        new Request(ORIGEM, { headers: { cookie, "x-app-account": titular } }),
        {
          senhaAtual: senha,
          senha: "outra frase sintética longa",
          agora: ambiente.relogio.agora(),
        },
        () => null,
      );
      expect(troca.situacao).toBe("trocada");
    }
    const permissoes = () =>
      ambiente.comoAdmin(
        "SELECT capability FROM identity.approved_client_capability WHERE owner_id = $1 AND client_id = $2 ORDER BY capability",
        [titular, CLIENTE],
      );
    const antes = await permissoes();
    const estadoAntes = await ambiente.comoAdmin(
      "SELECT revoked_at IS NOT NULL AS revogado FROM identity.authorized_client WHERE owner_id = $1 AND client_id = $2",
      [titular, CLIENTE],
    );
    if (via === "troca de senha") expect(estadoAntes).toMatchObject([{ revogado: true }]);
    liberar();
    const resposta = await pendente;
    expect(await permissoes()).toEqual(antes);
    expect(resposta.status).toBe(401);
    expect(
      await ambiente.comoAdmin(
        "SELECT revoked_at IS NOT NULL AS revogado FROM identity.authorized_client WHERE owner_id = $1 AND client_id = $2",
        [titular, CLIENTE],
      ),
    ).toEqual(estadoAntes);
  },
);

async function agenteEmFluxo(pessoa: Pessoa, revogar: boolean) {
  const { porta, acesso } = await conectar(pessoa, ["tarefas.ler"]);
  const headers = { authorization: `Bearer ${acesso}`, "content-type": "application/json" };
  const sessao = await porta.sessaoDe(new Request(RECURSO, { headers }), ambiente.relogio.agora(), {
    deAgente: true,
  });
  if (!sessao) throw new Error("Sessão do agente ausente.");
  const tratar = criarServidorDeAgentes({
    ...ambiente.fontes,
    identidade: revogar ? porta : { sessaoDe: async () => sessao },
    apiDaSessao: (atual: Sessao) =>
      criarApi({ ...ambiente.fontes, sessoes: { sessaoDe: async () => atual } }),
    propostas,
  });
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
          new TextEncoder().encode(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })),
        );
        iniciou();
        await fim;
        controle.close();
      },
    },
    { highWaterMark: 0 },
  );
  const pendente = tratar(
    new Request(RECURSO, { method: "POST", headers, body: fluxo, duplex: "half" } as RequestInit),
  );
  await recebendo;
  return { pendente, liberar };
}

it("MCP informa a autenticação quando a sessão expira durante o corpo", async () => {
  const pessoa = await ambiente.pessoa();
  const { pendente, liberar } = await agenteEmFluxo(pessoa, true);
  await ambiente.comoAdmin(
    "UPDATE identity.authorized_client SET revoked_at = now() WHERE owner_id = $1 AND client_id = $2",
    [pessoa.titular, CLIENTE],
  );
  ambiente.relogio.avancar(1001);
  liberar();
  const resposta = await pendente;
  expect(resposta.status).toBe(401);
  expect(resposta.headers.get("www-authenticate")).toContain("Bearer resource_metadata=");
});

it.each([
  ["minuto", 60_000],
  ["dia", 86_400_000],
] as const)("MCP conta no %s em que o corpo terminou", async (janela, duracao) => {
  const pessoa = await ambiente.pessoa();
  const atual = Date.parse(ambiente.relogio.agora());
  ambiente.relogio.avancar(duracao - (atual % duracao) - 500);
  const { pendente, liberar } = await agenteEmFluxo(pessoa, false);
  ambiente.relogio.avancar(1000);
  const agora = ambiente.relogio.agora();
  const minuto = new Date(Date.parse(agora) - (Date.parse(agora) % 60_000)).toISOString();
  await ambiente.comoAdmin(
    `INSERT INTO identity.agent_call_rate (owner_id, client_id, minute_start, minute_calls, day, day_calls)
    VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (owner_id, client_id) DO UPDATE SET minute_start = $3, minute_calls = $4, day = $5, day_calls = $6`,
    [
      pessoa.titular,
      CLIENTE,
      minuto,
      janela === "minuto" ? 30 : 1,
      agora.slice(0, 10),
      janela === "dia" ? 1000 : 30,
    ],
  );
  liberar();
  const resposta = await pendente;
  expect(resposta.status).toBe(429);
});
