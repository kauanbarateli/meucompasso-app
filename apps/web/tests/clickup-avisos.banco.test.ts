import { randomBytes } from "node:crypto";
import { criarClickupNoServidor } from "@app/clickup/servidor";
import { criarCanalSimuladoClickUp } from "@app/conectores/clickup/simulador-de-avisos";
import { conexoesParaIa, criarConexoes } from "@app/conexoes/servidor";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { criarSegredos } from "@app/servidor/segredos";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { criarRotaDeAvisosClickUp } from "../servidor/avisos-clickup.ts";

let ambiente: Ambiente;
let conexoes: ReturnType<typeof criarConexoes>;
const segredo = criarSegredos({ atual: 1, porNumero: new Map([[1, randomBytes(32)]]) });
const ids = { novo: () => ambiente.novoId() };
const disparar = vi.fn();
const portas = {
  get geracaoDoConteudo() {
    return conexoes.geracaoDoConteudo;
  },
  get publicarConteudo() {
    return conexoes.publicarConteudo;
  },
  async servicoValido(contexto: Parameters<typeof conexoesParaIa>[0], id: string) {
    return (await conexoesParaIa(contexto)).some(
      (item) => item.id === id && item.servico === "clickup",
    );
  },
};
const modulo = criarClickupNoServidor(async (contexto) =>
  (await conexoesParaIa(contexto))
    .filter((item) => item.servico === "clickup" && item.permissoes.includes("consultar_tarefas"))
    .map((item) => item.id),
);
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: [contaNoServidor, modulo], conta: contaNoServidor });
  conexoes = criarConexoes({
    banco: ambiente.banco,
    conta: contaNoServidor,
    provedores: [],
    segredos: segredo,
    chaveDosResumos: "chave-sintetica",
    relogio: ambiente.relogio,
    ids,
    retorno: () => "https://exemplo.invalid/retorno",
    registrar: () => {},
  });
});
afterAll(() => ambiente?.fechar());

async function pessoa() {
  const p = await ambiente.pessoa();
  await aceitar(ambiente.banco, p.titular, { privacidade: 1, termos: 1 });
  return p;
}
async function canalPara(p: Pessoa) {
  const conexao = ambiente.novoId();
  const id = ambiente.novoId();
  const provedor = criarCanalSimuladoClickUp();
  await ambiente.banco.comoPessoa(p.titular, async (banco) => {
    const agora = ambiente.relogio.agora();
    await banco
      .insertInto("connections")
      .values({
        owner_id: p.titular,
        id: conexao,
        version: 1,
        generation: 1,
        service: "clickup",
        external_id: conexao,
        label: "Sintética",
        status: "active",
        connected_at: agora,
        changed_at: agora,
        changed_channel: "web",
      })
      .execute();
    await banco
      .insertInto("connection_permissions")
      .values({
        owner_id: p.titular,
        connection_id: conexao,
        permission: "consultar_tarefas",
        version: 1,
      })
      .execute();
    await banco
      .insertInto("clickup_notice_channels")
      .values({
        owner_id: p.titular,
        id,
        connection_id: conexao,
        workspace_id: "espaco-sintetico",
        generation: 1,
        health: "active",
        checked_at: agora,
      })
      .execute();
    await segredo.guardar(banco, p.titular, id, {
      tipo: "aviso_clickup",
      chave: Buffer.from(provedor.segredo()).toString("base64"),
    });
  });
  return { conexao, id, provedor };
}
function rota(registrar?: (registro: object) => void) {
  return criarRotaDeAvisosClickUp({
    banco: ambiente.banco,
    conta: contaNoServidor,
    relogio: ambiente.relogio,
    ids,
    conexoes: { ...conexoes, ...portas },
    segredos: segredo,
    habilitada: true,
    ...(registrar && { registrar }),
    disparar,
  });
}
function pedido(
  envio: { bytes: Uint8Array; assinatura: string },
  endereco = "https://exemplo.invalid/aviso",
) {
  return new Request(endereco, {
    method: "POST",
    headers: { "x-signature": envio.assinatura },
    body: new Uint8Array(envio.bytes).buffer,
  });
}
async function contagens(p: Pessoa) {
  return ambiente.banco.comoPessoa(p.titular, async (banco) => {
    const eventos = await banco
      .selectFrom("clickup_notice_events")
      .selectAll()
      .where("owner_id", "=", p.titular)
      .execute();
    const pendentes = await banco
      .selectFrom("clickup_notice_pending")
      .selectAll()
      .where("owner_id", "=", p.titular)
      .execute();
    const trabalhos = await banco
      .selectFrom("jobs")
      .select("id")
      .where("owner_id", "=", p.titular)
      .where("kind", "=", "clickup")
      .execute();
    return { eventos, pendentes, trabalhos };
  });
}

it("recusa assinatura inválida sem criar registro nem trabalho", async () => {
  const p = await pessoa();
  const canal = await canalPara(p);
  const envio = canal.provedor.emitir({ evento: "um", tarefa: "tarefa", sequencia: 2 });
  if (!envio) throw new Error("Canal sintético suspenso.");
  expect((await rota()(pedido({ ...envio, assinatura: "0".repeat(64) }), canal.id)).status).toBe(
    401,
  );
  expect(await contagens(p)).toMatchObject({ eventos: [], pendentes: [], trabalhos: [] });
});
// A rota não tem sessão (ADR 0107): quem pede não muda a resposta, e ela não conta o motivo.
it("canal desconhecido e assinatura errada recebem a mesma resposta vazia, com ou sem cookie", async () => {
  const p = await pessoa();
  const canal = await canalPara(p);
  const envio = canal.provedor.emitir({ evento: "um", tarefa: "tarefa", sequencia: 2 });
  if (!envio) throw new Error("Canal sintético suspenso.");
  const recusas = [
    [{ ...envio, assinatura: "0".repeat(64) }, canal.id],
    [envio, ambiente.novoId()],
  ] as const;
  const respostas: [number, string][] = [];
  for (const cabecalhos of [{}, p.cabecalhos]) {
    for (const [aviso, destino] of recusas) {
      const chamada = pedido(aviso);
      for (const [nome, valor] of Object.entries<string>(cabecalhos))
        chamada.headers.set(nome, valor);
      const resposta = await rota()(chamada, destino);
      respostas.push([resposta.status, await resposta.text()]);
    }
  }
  expect(respostas).toEqual(Array(4).fill([401, ""]));
  expect(await contagens(p)).toMatchObject({ eventos: [], pendentes: [], trabalhos: [] });
});
it("três avisos iguais e um antigo criam uma única pista e um trabalho", async () => {
  const p = await pessoa();
  const canal = await canalPara(p);
  const envio = canal.provedor.emitir({ evento: "um", tarefa: "tarefa", sequencia: 2 });
  const antigo = canal.provedor.emitir({ evento: "antigo", tarefa: "tarefa", sequencia: 1 });
  if (!envio || !antigo) throw new Error("Canal sintético suspenso.");
  for (let i = 0; i < 3; i++) expect((await rota()(pedido(envio), canal.id)).status).toBe(204);
  expect((await rota()(pedido(antigo), canal.id)).status).toBe(204);
  const dados = await contagens(p);
  expect(dados.eventos).toHaveLength(1);
  expect(dados.pendentes).toHaveLength(1);
  expect(Number(dados.pendentes[0]?.sequence)).toBe(2);
  expect(dados.trabalhos).toHaveLength(1);
});
it("com módulo desativado responde e ignora o aviso", async () => {
  const p = await pessoa();
  const canal = await canalPara(p);
  await ambiente.comoAdmin(
    "INSERT INTO module_settings (owner_id,id,version,module,hidden,disabled,created_at,changed_at,changed_channel) VALUES ($1,$2,1,'clickup',false,true,$3,$3,'web')",
    [p.titular, ambiente.novoId(), ambiente.relogio.agora()],
  );
  const envio = canal.provedor.emitir({ evento: "um", tarefa: "tarefa", sequencia: 2 });
  if (!envio) throw new Error("Canal sintético suspenso.");
  expect((await rota()(pedido(envio), canal.id)).status).toBe(204);
  expect(await contagens(p)).toMatchObject({ eventos: [], pendentes: [], trabalhos: [] });
});
it("isola canais e não aceita a assinatura da outra conta", async () => {
  const a = await pessoa();
  const b = await pessoa();
  const canalA = await canalPara(a);
  const canalB = await canalPara(b);
  const envio = canalA.provedor.emitir({ evento: "um", tarefa: "tarefa", sequencia: 2 });
  if (!envio) throw new Error("Canal sintético suspenso.");
  const antes = await contagens(b);
  vi.doMock("../servidor/montagem.ts", async (original) => ({
    ...(await original<typeof import("../servidor/montagem.ts")>()),
    montagem: () => ({ receberAvisoClickUp: rota() }),
  }));
  try {
    const { POST } = await import("../app/api/webhooks/clickup/[canal]/route.ts");
    const enviar = (canal: string) =>
      POST(pedido(envio, `https://exemplo.invalid/api/webhooks/clickup/${canal}`), {
        params: Promise.resolve({ canal }),
      });
    const alheia = await enviar(canalB.id);
    const ausente = await enviar(ambiente.novoId());
    expect(alheia.status).toBe(401);
    expect(ausente.status).toBe(alheia.status);
    expect(await alheia.text()).toBe(await ausente.text());
    expect(await contagens(b)).toEqual(antes);
    expect((await enviar(canalA.id)).status).toBe(204);
    expect((await contagens(a)).eventos).toHaveLength(1);
  } finally {
    vi.doUnmock("../servidor/montagem.ts");
  }
});

it("diagnóstico não contém dados do aviso nem assinatura", async () => {
  const p = await pessoa();
  const canal = await canalPara(p);
  const registros: object[] = [];
  const dados = {
    evento: "evento-sintetico-privado",
    tarefa: "tarefa-sintetica-privada",
    sequencia: 1,
    titulo: "conteudo-sintetico-privado",
  };
  const envio = canal.provedor.emitir(dados);
  if (!envio) throw new Error("Canal sintético suspenso.");
  expect((await rota((registro) => registros.push(registro))(pedido(envio), canal.id)).status).toBe(
    204,
  );
  expect(registros).toEqual([
    expect.objectContaining({
      evento: "conexao",
      codigo: "aceito",
      contagem: 1,
      duracao_ms: expect.any(Number),
    }),
  ]);
  const texto = JSON.stringify(registros);
  expect(texto).not.toContain(dados.evento);
  expect(texto).not.toContain(dados.tarefa);
  expect(texto).not.toContain(dados.titulo);
  expect(texto).not.toContain(envio.assinatura);
});
