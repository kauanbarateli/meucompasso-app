// Segunda leitura de MC12-03 (479cea93, já em junta/leva-114). Só dados sintéticos.
// Destino: apps/web/tests/sonda-mc12-03-2.banco.test.ts
// Comando: pnpm vitest run --project banco --reporter=default apps/web/tests/sonda-mc12-03-2.banco.test.ts
// Esperado: T1, T2 e T3 vermelhas (defeitos); T4 e T5 verdes (proteções).
// O preparo é o de clickup-conferencia.banco.test.ts, sem mudança de regra.
import { randomBytes } from "node:crypto";
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import {
  criarClickupNoServidor,
  registrarAvisoClickUp,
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
import { criarRotaDeAvisosClickUp } from "../servidor/avisos-clickup.ts";

const SEGUNDO = 1_000;
const MIN = 60 * SEGUNDO;
const QUINZE = 15 * MIN;

let ambiente: Ambiente;
let conexoes: ReturnType<typeof criarConexoes>;
/** Verdadeiro: o ClickUp responde 503 a tudo. */
let foraDoAr = false;
/** Verdadeiro: o serviço de canais falha. */
let canalFora = false;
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
  transportar: async (pedido) =>
    foraDoAr ? new Response(null, { status: 503 }) : simulado.transportar(pedido),
  avisos: { segredos, servico },
});

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: [contaNoServidor, clickup], conta: contaNoServidor });
  conexoes = criarConexoes({
    banco: ambiente.banco,
    conta: contaNoServidor,
    provedores: [],
    segredos,
    relogio: ambiente.relogio,
    ids,
    retorno: () => "https://exemplo.invalid/retorno",
    registrar: () => {},
  });
});
beforeEach(() => {
  foraDoAr = false;
  canalFora = false;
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

it("T1 com o serviço de canais fora do ar, a conferência ainda traz a mudança", async () => {
  const { p, token } = await comTarefas(dados(1));
  // As tarefas respondem; só o serviço de canais falha. É o caso "com os avisos desligados".
  canalFora = true;
  simulado.registrar(token, dados(2));
  await passar(QUINZE);
  await assentar();
  console.log("T1 próxima conferência em (min):", (await marcadas(p)).map((ms) => ms / MIN));
  expect(await copia(p)).toBe(2);
});

it("T2 depois de duas horas de ClickUp fora do ar, a mudança chega no próximo intervalo", async () => {
  const { p, conexao, token } = await comTarefas(dados(1));
  foraDoAr = true;
  await passar(QUINZE);
  for (const espera of [1, 5, 15, 30, 60]) await passar(espera * MIN + SEGUNDO);
  foraDoAr = false;
  simulado.registrar(token, dados(2));
  await passar(QUINZE);
  await assentar();
  const catalogo = await p.consulta("catalogoClickUp", { conexao });
  console.log("T2 cargas (com alguma, o botão fica desligado):", catalogo.corpo.data.cargas);
  expect(await copia(p)).toBe(2);
});

it("T3 uma tarefa de descrição longa não impede as outras de chegar", async () => {
  const { p, token } = await comTarefas(dados(1));
  const novas = dados(3);
  simulado.registrar(token, {
    ...novas,
    tasks: novas.tasks.map((tarefa, i) =>
      i === 1 ? { ...tarefa, description: "a".repeat(10_001) } : tarefa,
    ),
  });
  await passar(QUINZE);
  await assentar();
  expect(await copia(p)).toBeGreaterThanOrEqual(2);
});

it("T4 só o serviço chama a função do canal, e de fora ela não diz se o canal existe", async () => {
  const { canal } = await comTarefas(dados(1));
  const permissoes = await ambiente.comoAdmin(
    `SELECT papel,
        has_schema_privilege(papel::name, 'channel_entry', 'USAGE') AS esquema,
        has_schema_privilege(papel::name, 'channel_entry', 'CREATE') AS cria,
        has_function_privilege(papel::name, 'channel_entry.clickup_notice_owner(uuid)', 'EXECUTE') AS chama
       FROM unnest(ARRAY['app_person','app_secrets','app_service','app_worker']) AS papel ORDER BY 1`,
  );
  const nada = { esquema: false, cria: false, chama: false };
  expect(permissoes).toEqual([
    { papel: "app_person", ...nada },
    { papel: "app_secrets", ...nada },
    { papel: "app_service", esquema: true, cria: false, chama: true },
    { papel: "app_worker", ...nada },
  ]);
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
  const enviar = async (id: string) => {
    const resposta = await rota(
      new Request("https://exemplo.invalid/aviso", {
        method: "POST",
        headers: { "x-signature": "0".repeat(64) },
        body: "{}",
      }),
      id,
    );
    return { status: resposta.status, corpo: await resposta.text() };
  };
  expect(await enviar(canal)).toEqual({ status: 401, corpo: "" });
  expect(await enviar(ambiente.novoId())).toEqual({ status: 401, corpo: "" });
});

it("T5 três avisos iguais e um antigo, passado o intervalo, pedem uma leitura só", async () => {
  const { p, canal } = await comTarefas(dados(2));
  await passar(MIN);
  const antes = simulado.quantidadeDePedidos();
  expect(await avisar(p, canal, "um", 2)).toBe("gravado");
  expect(await avisar(p, canal, "um", 2)).toBe("ignorado");
  expect(await avisar(p, canal, "um", 2)).toBe("ignorado");
  await executar();
  const depois = simulado.quantidadeDePedidos();
  expect(depois).toBeGreaterThan(antes);
  expect(await avisar(p, canal, "antigo", 1)).toBe("ignorado");
  // Sem passar do intervalo, uma leitura a mais ficaria só adiada, e o teste não a veria.
  await passar(MIN + SEGUNDO);
  await executar();
  expect(simulado.quantidadeDePedidos()).toBe(depois);
});
