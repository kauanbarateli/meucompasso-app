/** A conferência dos avisos do ClickUp: o que a faz parar, voltar e apagar. Só dados sintéticos. */
import { randomBytes } from "node:crypto";
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import {
  apagarCopiaDaConexao,
  criarClickupNoServidor,
  faltaParaOAviso,
  registrarAvisoClickUp,
  retomarAvisosDaConexao,
} from "@app/clickup/servidor";
import {
  criarClickUpSimulado,
  type DadosSimuladosClickUp,
} from "@app/conectores/clickup/simulador";
import { criarServicoDeAvisosSimulado } from "@app/conectores/clickup/simulador-de-avisos";
import { conexoesParaIa, criarConexoes } from "@app/conexoes/servidor";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import type { Contexto, Ler } from "@app/servidor/modulo";
import { criarSegredos } from "@app/servidor/segredos";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { criarRotaDeAvisosClickUp, rodarAteOAviso } from "../servidor/avisos-clickup.ts";

const SEGUNDO = 1_000;
const MIN = 60 * SEGUNDO;
const DIA = 24 * 60 * MIN;
const QUINZE = 15 * MIN;
/** As esperas da fila, da primeira à sétima tentativa. */
const ESPERAS_DA_FILA = [1, 5, 15, 30, 60, 180, 360];

let ambiente: Ambiente;
let conexoes: ReturnType<typeof criarConexoes>;
/** Verdadeiro: o ClickUp responde 503 a tudo. */
let foraDoAr = false;
/** Verdadeiro: o serviço de canais falha. */
let canalFora = false;
/** Verdadeiro: nem se chega a usar o acesso da conta. */
let acessoFora = false;
const simulado = criarClickUpSimulado();
const canais = criarServicoDeAvisosSimulado();
const servico = {
  async assegurar(id: string, sinal: AbortSignal) {
    if (canalFora) throw new Error("Canal sintético fora do ar.");
    return canais.assegurar(id, sinal);
  },
};
const segredos = criarSegredos({ atual: 1, porNumero: new Map([[1, randomBytes(32)]]) });
const tokens = new Map<Id, string>();
/** Por acesso: as contas dos casos anteriores seguem conferindo na mesma fila. */
const pedidosPorAcesso = new Map<string, number>();
const pedidosDe = (token: string) => pedidosPorAcesso.get(token) ?? 0;
const ids = { novo: () => ambiente.novoId() };
const autorizadas = async (contexto: Contexto) =>
  (await conexoesParaIa(contexto))
    .filter((item) => item.servico === "clickup" && item.permissoes.includes("consultar_tarefas"))
    .map((item) => item.id);
const portas = {
  servicoValido: async (contexto: Contexto, id: Id) => (await autorizadas(contexto)).includes(id),
  geracaoDoConteudo: (contexto: Contexto, alvo: { conexao: Id; permissao: string }) =>
    conexoes.geracaoDoConteudo(contexto, alvo),
  publicarConteudo: (...args: Parameters<typeof conexoes.publicarConteudo>) =>
    conexoes.publicarConteudo(...args),
  async comAcessoDoConector(
    ler: Ler,
    alvo: { conexao: Id; permissao: string },
    usar: (token: string, geracao: number) => Promise<void>,
  ) {
    if (acessoFora) throw new Error("Acesso sintético indisponível.");
    const geracao = await ler((contexto) => conexoes.geracaoDoConteudo(contexto, alvo));
    const token = tokens.get(alvo.conexao);
    if (geracao === null || !token) return false;
    await usar(token, geracao);
    return true;
  },
  informarRevogacao: (contexto: Contexto, id: Id, geracao: number) =>
    conexoes.informarOcorrencia(contexto, id, geracao, {
      tipo: "perdeu_autorizacao",
      motivo: "revogada",
    }),
};
// Como na montagem: com o serviço de avisos, mandar carregar já cria o canal e a conferência.
const clickup = criarClickupNoServidor(autorizadas, {
  portas,
  ids,
  transportar: async (pedido) => {
    const acesso = pedido.headers.get("authorization") ?? "";
    pedidosPorAcesso.set(acesso, pedidosDe(acesso) + 1);
    return foraDoAr ? new Response(null, { status: 503 }) : simulado.transportar(pedido);
  },
  avisos: { segredos, servico },
});

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: [contaNoServidor, clickup], conta: contaNoServidor });
  conexoes = criarConexoes({
    banco: ambiente.banco,
    conta: contaNoServidor,
    provedores: [],
    segredos,
    chaveDosResumos: "chave-sintetica",
    relogio: ambiente.relogio,
    ids,
    retorno: () => "https://exemplo.invalid/retorno",
    registrar: () => {},
  });
});
beforeEach(() => {
  foraDoAr = false;
  canalFora = false;
  acessoFora = false;
});
afterAll(() => ambiente?.fechar());

function dados(
  quantidade: number,
  { fechadas = [], listas = 1 }: { fechadas?: readonly number[]; listas?: number } = {},
): DadosSimuladosClickUp {
  const agora = String(Date.parse(ambiente.relogio.agora()));
  return {
    workspace: "sintetico",
    identidade: "minha",
    spaces: [{ id: "espaco", name: "Espaço" }],
    folders: {},
    lists: {
      espaco: Array.from({ length: listas }, (_, i) => ({ id: `lista-${i}`, name: `Lista ${i}` })),
    },
    tasks: Array.from({ length: quantidade }, (_, i) => ({
      id: `tarefa-${i}`,
      name: `Tarefa ${i}`,
      space: { id: "espaco" },
      list: { id: `lista-${i % listas}` },
      status: fechadas.includes(i)
        ? { status: "Concluída", type: "closed" }
        : { status: "Aberta", type: "open" },
      ...(fechadas.includes(i) && { date_closed: agora }),
      assignees: [{ id: "minha" }],
    })),
  };
}

const executar = () => criarExecutor({ ...ambiente.fontes, modulos: [clickup] }).executar();
async function passar(ms: number) {
  ambiente.relogio.avancar(ms);
  await executar();
}
/** O reagendamento curto é de meio minuto: passa dele e do intervalo entre cargas. */
async function assentar() {
  for (let i = 0; i < 4; i++) await passar(30 * SEGUNDO);
}

/** Uma pessoa com o espaço escolhido, a primeira carga feita, o canal ativo e a conferência viva. */
async function comTarefas(conteudo: DadosSimuladosClickUp) {
  const p = await ambiente.pessoa();
  await aceitar(ambiente.banco, p.titular, { privacidade: 1, termos: 1 });
  const conexao = ambiente.novoId();
  const token = `token-sintetico-${conexao}`;
  tokens.set(conexao, token);
  simulado.registrar(token, conteudo);
  const agora = ambiente.relogio.agora();
  await ambiente.comoAdmin(
    `INSERT INTO connections (owner_id, id, version, generation, service, external_id, label, status,
       connected_at, changed_at, changed_channel)
     VALUES ($1, $2, 1, 1, 'clickup', $3, 'Conta sintética', 'active', $4, $4, 'web')`,
    [p.titular, conexao, `externa-${conexao}`, agora],
  );
  await ambiente.comoAdmin(
    `INSERT INTO connection_permissions (owner_id, connection_id, permission, version)
     VALUES ($1, $2, 'consultar_tarefas', 1)`,
    [p.titular, conexao],
  );
  const descoberta = await p.comando("descobrirClickUp", {
    changes: { connection_id: { next: conexao } },
  });
  expect(descoberta.corpo.receipt.result).toBe("applied");
  await executar();
  await escolher(p, conexao, "space", true);
  const carga = await p.comando("iniciarCargaClickUp", {
    changes: { connection_id: { next: conexao }, workspace_id: { next: "sintetico" } },
  });
  expect(carga.corpo.receipt.result).toBe("applied");
  await executar();
  await assentar();
  const [canal] = await ambiente.comoAdmin<{ id: Id; health: string }>(
    "SELECT id, health FROM clickup_notice_channels WHERE owner_id = $1",
    [p.titular],
  );
  if (!canal) throw new Error("O canal não foi criado.");
  expect(canal.health).toBe("active");
  expect(await cargas(p)).toBe(0);
  return { p, conexao, token, canal: canal.id };
}

/** Marca ou desmarca o espaço inteiro, ou uma lista pelo identificador de fora. */
async function escolher(
  p: Pessoa,
  conexao: Id,
  tipo: "space" | "list",
  selected: boolean,
  externo?: string,
) {
  const catalogo = await p.consulta("catalogoClickUp", { conexao });
  const item = catalogo.corpo.data.itens.find(
    (linha: { kind: string; external_id: string }) =>
      linha.kind === tipo && (!externo || linha.external_id === externo),
  );
  const recibo = await p.comando("escolherListaClickUp", {
    entity_id: item.id,
    observed_version: item.version,
    changes: { selected: { seen: !selected, next: selected } },
  });
  expect(recibo.corpo.receipt.result).toBe("applied");
}

const contar = async (texto: string, valores: unknown[]) =>
  Number((await ambiente.comoAdmin<{ total: string }>(texto, valores))[0]?.total);
const daPessoa = (tabela: string, p: Pessoa) =>
  contar(`SELECT count(*) AS total FROM ${tabela} WHERE owner_id = $1`, [p.titular]);
const copia = (p: Pessoa) => daPessoa("clickup_task_access", p);
const cargas = (p: Pessoa) => daPessoa("clickup_loads", p);
const perdas = (p: Pessoa) => daPessoa("clickup_notice_losses", p);
/** Cargas sem nenhum trabalho que as termine: é o que trava "Atualizar agora". */
const orfas = (p: Pessoa) =>
  contar(
    `SELECT count(*) AS total FROM clickup_loads l WHERE l.owner_id = $1 AND NOT EXISTS (
       SELECT 1 FROM jobs j WHERE j.owner_id = l.owner_id AND j.entity_id = l.id
          AND j.status IN ('pending', 'running'))`,
    [p.titular],
  );
const segredosDe = (id: Id) =>
  contar("SELECT count(*) AS total FROM connection_private.connection_secrets WHERE id = $1", [id]);
const conexaoDe = async (conexao: Id) => {
  const [linha] = await ambiente.comoAdmin<{ status: string; updated_at: Date | null }>(
    "SELECT status, updated_at FROM connections WHERE id = $1",
    [conexao],
  );
  if (!linha) throw new Error("Conexão sintética ausente.");
  return linha;
};
/** A conferência que está marcada, e para daqui a quanto. */
async function marcadas(p: Pessoa) {
  const linhas = await ambiente.comoAdmin<{ run_at: Date | null }>(
    `SELECT run_at FROM jobs WHERE owner_id = $1 AND entity_type = 'conferirPeriodicaClickUp'
        AND status = 'pending'`,
    [p.titular],
  );
  const agora = Date.parse(ambiente.relogio.agora());
  return linhas.map((linha) => (linha.run_at ? linha.run_at.getTime() - agora : 0));
}

/** O que a reconexão grava em `connections`: ativa de novo, com outra geração. */
async function reconectar(conexao: Id, token: string, conteudo: DadosSimuladosClickUp) {
  simulado.registrar(token, conteudo);
  await ambiente.comoAdmin(
    `UPDATE connections SET status = 'active', reason = NULL, needs_since = NULL,
       generation = generation + 1, version = version + 1 WHERE id = $1`,
    [conexao],
  );
}
const contexto = (banco: Contexto["banco"], p: Pessoa): Contexto => ({
  banco,
  titular: p.titular,
  fuso: fuso("UTC"),
  agora: ambiente.relogio.agora(),
});
const avisar = (p: Pessoa, canal: Id, evento: string, sequencia: number) =>
  ambiente.banco.comoPessoa(p.titular, (banco) =>
    registrarAvisoClickUp(contexto(banco, p), ids, portas, canal, {
      evento,
      tarefa: "tarefa-1",
      sequencia,
    }),
  );

it("sem aviso nenhum, a mudança chega na conferência seguinte", async () => {
  const { p, token } = await comTarefas(dados(1));
  expect(await copia(p)).toBe(1);
  simulado.registrar(token, dados(2));
  await passar(QUINZE);
  await assentar();
  expect(await copia(p)).toBe(2);
});

it("reconectado logo depois da recusa, a mudança chega na conferência seguinte", async () => {
  const { p, conexao, token } = await comTarefas(dados(1));
  simulado.revogar(token);
  await passar(QUINZE);
  await assentar();
  expect((await conexaoDe(conexao)).status).toBe("needs_reconnect");
  expect(await cargas(p)).toBe(0);
  await reconectar(conexao, token, dados(2));
  await passar(QUINZE);
  await assentar();
  expect(await cargas(p)).toBe(0);
  expect(await copia(p)).toBe(2);
});

it("com a conexão parada, a conferência continua marcada, com espera cada vez maior", async () => {
  const { p, token } = await comTarefas(dados(1));
  simulado.revogar(token);
  await passar(QUINZE);
  await assentar();
  const esperas: number[] = [];
  for (let volta = 0; volta < 10; volta++) {
    const [falta, ...sobra] = await marcadas(p);
    expect(sobra).toEqual([]);
    esperas.push(falta ?? 0);
    await passar(falta ?? 0);
  }
  expect(esperas.at(-1)).toBe(DIA);
  expect(Math.max(...esperas)).toBeLessThanOrEqual(DIA);
});

it("reconectado depois de uma conferência perdida, ela volta e os avisos valem", async () => {
  const { p, conexao, token, canal } = await comTarefas(dados(1));
  simulado.revogar(token);
  await passar(QUINZE);
  await passar(QUINZE);
  expect((await conexaoDe(conexao)).status).toBe("needs_reconnect");
  await reconectar(conexao, token, dados(2));
  await passar(QUINZE);
  await assentar();
  const aviso = await avisar(p, canal, "depois-de-reconectar", 1);
  await assentar();
  expect(await copia(p)).toBe(2);
  expect(aviso).toBe("gravado");
});

it("a autorização refeita antecipa a conferência, sem esperar o dia", async () => {
  const { p, conexao, token } = await comTarefas(dados(1));
  simulado.revogar(token);
  await passar(QUINZE);
  await assentar();
  for (let dia = 0; dia < 5; dia++) await passar(DIA);
  await reconectar(conexao, token, dados(2));
  await ambiente.banco.comoPessoa(p.titular, (banco) =>
    retomarAvisosDaConexao(contexto(banco, p), ids, { conexao, geracao: 2 }),
  );
  await executar();
  await assentar();
  expect(await copia(p)).toBe(2);
  expect(await marcadas(p)).toHaveLength(1);
});

it("depois de um dia com o ClickUp fora do ar, a conferência volta sozinha", async () => {
  const { p, conexao, token } = await comTarefas(dados(1));
  const antes = (await conexaoDe(conexao)).updated_at;
  foraDoAr = true;
  await passar(QUINZE);
  for (const espera of ESPERAS_DA_FILA) {
    await passar(espera * MIN + SEGUNDO);
    expect(await orfas(p)).toBe(0);
  }
  // A lista está parada: a conexão não pode dizer que atualizou agora.
  expect((await conexaoDe(conexao)).updated_at).toEqual(antes);
  foraDoAr = false;
  simulado.registrar(token, dados(2));
  await passar(QUINZE);
  await assentar();
  expect(await cargas(p)).toBe(0);
  expect(await copia(p)).toBe(2);
});

it("com o serviço de canais fora do ar, a mudança ainda chega na conferência", async () => {
  const { p, token } = await comTarefas(dados(1));
  const canal = () =>
    ambiente.comoAdmin(
      "SELECT generation, health, checked_at FROM clickup_notice_channels WHERE owner_id = $1",
      [p.titular],
    );
  const antes = await canal();
  canalFora = true;
  simulado.registrar(token, dados(2));
  await passar(QUINZE);
  await assentar();
  expect(await copia(p)).toBe(2);
  expect(await canal()).toEqual(antes);
  const [falta, ...sobra] = await marcadas(p);
  expect(sobra).toEqual([]);
  expect(falta).toBeLessThanOrEqual(QUINZE);
});

it("a carga presa numa espera longa por falha é refeita na conferência", async () => {
  const { p, token } = await comTarefas(dados(1));
  foraDoAr = true;
  await passar(QUINZE);
  for (const espera of [1, 5, 15, 30, 60]) await passar(espera * MIN + SEGUNDO);
  foraDoAr = false;
  simulado.registrar(token, dados(2));
  await passar(QUINZE);
  await assentar();
  expect(await cargas(p)).toBe(0);
  expect(await copia(p)).toBe(2);
});

it("a espera que o ClickUp pediu não é encurtada pela conferência", async () => {
  const { p, token } = await comTarefas(dados(1));
  simulado.registrar(token, dados(2));
  simulado.limitarProxima(token, 60 * 60);
  await passar(QUINZE);
  await executar();
  const pedidos = pedidosDe(token);
  await passar(QUINZE + MIN);
  await assentar();
  expect(pedidosDe(token)).toBe(pedidos);
  expect(await copia(p)).toBe(1);
});

it("título e descrição grandes entram cortados e não prendem a lista", async () => {
  const { p, token } = await comTarefas(dados(1));
  const novas = dados(3);
  simulado.registrar(token, {
    ...novas,
    tasks: novas.tasks.map((tarefa, i) =>
      i === 1
        ? { ...tarefa, name: `${"a".repeat(198)}😀fim`, description: "a".repeat(10_001) }
        : tarefa,
    ),
  });
  await passar(QUINZE);
  await assentar();
  expect(await copia(p)).toBe(3);
  const [grande] = await ambiente.comoAdmin<{
    content: { titulo: string; descricao: string; cortada?: boolean };
  }>(
    `SELECT content FROM clickup_task_access WHERE owner_id = $1 AND content->>'id' = 'tarefa-1'`,
    [p.titular],
  );
  expect(grande?.content.cortada).toBe(true);
  expect(grande?.content.titulo).toBe(`${"a".repeat(198)}…`);
  expect(grande?.content.descricao).toHaveLength(10_000);
});

it("a conferência que a fila abandona é marcada de novo", async () => {
  const { p, token } = await comTarefas(dados(1));
  acessoFora = true;
  await passar(QUINZE);
  for (const espera of ESPERAS_DA_FILA) await passar(espera * MIN + SEGUNDO);
  const desistidas = await contar(
    `SELECT count(*) AS total FROM jobs WHERE owner_id = $1 AND status = 'failed'
        AND entity_type = 'conferirPeriodicaClickUp'`,
    [p.titular],
  );
  expect(desistidas).toBeGreaterThan(0);
  expect(await marcadas(p)).toHaveLength(1);
  acessoFora = false;
  simulado.registrar(token, dados(2));
  await passar(DIA);
  await assentar();
  expect(await copia(p)).toBe(2);
});

it("em dia, a tela não diz que o ClickUp pediu para esperar", async () => {
  const { p, conexao } = await comTarefas(dados(1));
  const catalogo = await p.consulta("catalogoClickUp", { conexao });
  expect(catalogo.corpo.data.cargas).toEqual([]);
  expect(catalogo.corpo.data.esperando).toBe(false);
});

it("desmarcar todas as listas tira as tarefas delas, sem mexer no que é da pessoa", async () => {
  const { p, conexao } = await comTarefas(dados(2));
  const vinculos = await daPessoa("clickup_task_links", p);
  await escolher(p, conexao, "space", false);
  await passar(QUINZE);
  await assentar();
  expect(await copia(p)).toBe(0);
  expect(await daPessoa("clickup_task_links", p)).toBe(vinculos);
  expect(await perdas(p)).toBe(0);
});

it("desmarcar uma das listas não vira perda de acesso", async () => {
  const { p, conexao } = await comTarefas(dados(2, { listas: 2 }));
  expect(await copia(p)).toBe(2);
  await escolher(p, conexao, "list", false, "lista-1");
  await passar(QUINZE);
  await assentar();
  expect(await copia(p)).toBe(1);
  expect(await perdas(p)).toBe(0);
});

it("tarefa concluída há mais de trinta dias não vira perda de acesso", async () => {
  const { p } = await comTarefas(dados(2, { fechadas: [1] }));
  expect(await copia(p)).toBe(2);
  await passar(31 * DIA);
  await assentar();
  expect(await copia(p)).toBe(1);
  expect(await perdas(p)).toBe(0);
});

it("corpo grande recebe a mesma resposta em canal que existe e em canal que não existe", async () => {
  const { canal } = await comTarefas(dados(1));
  const rota = criarRotaDeAvisosClickUp({
    banco: ambiente.banco,
    conta: contaNoServidor,
    relogio: ambiente.relogio,
    ids,
    conexoes: { ...conexoes, ...portas },
    segredos,
    habilitada: true,
    disparar: () => {},
  });
  const enviar = async (id: string) =>
    (
      await rota(
        new Request("https://exemplo.invalid/aviso", {
          method: "POST",
          headers: { "x-signature": "0".repeat(64) },
          body: new Uint8Array(256 * 1024 + 1).buffer,
        }),
        id,
      )
    ).status;
  expect(await enviar(canal)).toBe(413);
  expect(await enviar(ambiente.novoId())).toBe(413);
});

it("um aviso logo depois de uma carga espera o intervalo mínimo", async () => {
  const { p, token, canal } = await comTarefas(dados(1));
  await passar(QUINZE);
  await executar();
  simulado.registrar(token, dados(2));
  expect(await avisar(p, canal, "logo-em-seguida", 1)).toBe("gravado");
  await executar();
  expect(await copia(p)).toBe(1);
  expect(await cargas(p)).toBe(0);
  await passar(MIN);
  await assentar();
  expect(await copia(p)).toBe(2);
});

it("o segundo aviso em menos de um minuto é atendido sem esperar outro uso", async () => {
  const { p, token, canal } = await comTarefas(dados(1));
  await passar(QUINZE);
  await executar();
  simulado.registrar(token, dados(2));
  expect(await avisar(p, canal, "logo-em-seguida", 1)).toBe("gravado");
  const esperas: number[] = [];
  await rodarAteOAviso(
    {
      canal,
      falta: () =>
        ambiente.banco.comoPessoa(p.titular, (banco) => faltaParaOAviso(contexto(banco, p), canal)),
    },
    executar,
    async (ms) => {
      esperas.push(ms);
      ambiente.relogio.avancar(ms);
    },
  );
  await executar();
  expect(esperas.length).toBeGreaterThan(0);
  expect(Math.max(...esperas)).toBeLessThanOrEqual(MIN);
  expect(await copia(p)).toBe(2);
});

it("uma queda não é apresentada como pedido de espera", async () => {
  const { p, conexao } = await comTarefas(dados(1));
  foraDoAr = true;
  await passar(QUINZE);
  await executar();
  const catalogo = await p.consulta("catalogoClickUp", { conexao });
  expect(catalogo.corpo.data).toMatchObject({ esperando: false, semResposta: true });
});

it("o limite do ClickUp é apresentado como pedido de espera", async () => {
  const { p, conexao, token } = await comTarefas(dados(1));
  simulado.limitarProxima(token, 60 * 60);
  await passar(QUINZE);
  await executar();
  const catalogo = await p.consulta("catalogoClickUp", { conexao });
  expect(catalogo.corpo.data).toMatchObject({ esperando: true, semResposta: false });
});

it("aviso e marca saem depois de trinta dias", async () => {
  const { p, canal } = await comTarefas(dados(2));
  expect(await avisar(p, canal, "antigo", 1)).toBe("gravado");
  await assentar();
  expect(await daPessoa("clickup_notice_events", p)).toBe(1);
  expect(await daPessoa("clickup_notice_watermarks", p)).toBe(1);
  await passar(31 * DIA);
  await assentar();
  expect(await daPessoa("clickup_notice_events", p)).toBe(0);
  expect(await daPessoa("clickup_notice_watermarks", p)).toBe(0);
});

it("desativar a área apaga a chave, e religar depois de 31 dias recria canal e conferência", async () => {
  const { p, token, canal } = await comTarefas(dados(1));
  const desativacao = clickup.desativacao;
  if (!desativacao?.desativavel) throw new Error("ClickUp sem desativação.");
  await ambiente.comoAdmin(
    `INSERT INTO module_settings (owner_id, id, version, module, hidden, disabled, created_at,
       changed_at, changed_channel) VALUES ($1, $2, 1, 'clickup', false, true, $3, $3, 'web')`,
    [p.titular, ambiente.novoId(), ambiente.relogio.agora()],
  );
  await ambiente.banco.comoPessoa(p.titular, (banco) => desativacao.pausar(contexto(banco, p)));
  expect(await segredosDe(canal)).toBe(0);
  expect(await daPessoa("clickup_notice_channels", p)).toBe(0);
  // O que a limpeza da fila faz depois do prazo: nada sobra para reabrir.
  await ambiente.comoAdmin("DELETE FROM jobs WHERE owner_id = $1", [p.titular]);
  simulado.registrar(token, dados(2));
  await passar(31 * DIA);
  await ambiente.comoAdmin("UPDATE module_settings SET disabled = false WHERE owner_id = $1", [
    p.titular,
  ]);
  await ambiente.banco.comoPessoa(p.titular, (banco) => desativacao.retomar(contexto(banco, p)));
  await executar();
  await assentar();
  expect(await daPessoa("clickup_notice_channels", p)).toBe(1);
  expect(await marcadas(p)).toHaveLength(1);
  expect(await copia(p)).toBe(2);
});

it("desconectar apaga a chave do canal, e a conferência atrasada não a recria", async () => {
  const { p, conexao, canal } = await comTarefas(dados(1));
  expect(await segredosDe(canal)).toBe(1);
  await ambiente.banco.comoPessoa(p.titular, (banco) =>
    apagarCopiaDaConexao({ banco, titular: p.titular }, conexao),
  );
  expect(await segredosDe(canal)).toBe(0);
  await passar(QUINZE);
  await assentar();
  expect(await segredosDe(canal)).toBe(0);
  expect(await copia(p)).toBe(0);
});

it("excluir os dados de A apaga a chave de A e não toca no canal de B", async () => {
  const a = await comTarefas(dados(1));
  const b = await comTarefas(dados(1));
  const { dadosDaConta } = clickup;
  if (!dadosDaConta || !("excluirDoTitular" in dadosDaConta))
    throw new Error("ClickUp sem exclusão.");
  await ambiente.banco.comoPessoa(a.p.titular, (banco) =>
    dadosDaConta.excluirDoTitular(contexto(banco, a.p)),
  );
  expect(await segredosDe(a.canal)).toBe(0);
  expect(await segredosDe(b.canal)).toBe(1);
  simulado.registrar(b.token, dados(2));
  await passar(QUINZE);
  await assentar();
  expect(await copia(b.p)).toBe(2);
});
