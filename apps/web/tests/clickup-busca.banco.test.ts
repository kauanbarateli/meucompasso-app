/** Encontrar tarefas do ClickUp sem trazê-las, pela API, com o simulador (MC12-02). */
import type { Id } from "@app/base/identificadores";
import { respostaDaBusca, respostaDaTarefaDoClickUp } from "@app/clickup/contrato";
import { criarClickupNoServidor } from "@app/clickup/servidor";
import {
  criarClickUpSimulado,
  type DadosSimuladosClickUp,
  type TarefaSimuladaClickUp,
} from "@app/conectores/clickup/simulador";
import { conexoesParaIa, criarConexoes } from "@app/conexoes/servidor";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import type { Contexto, Ler } from "@app/servidor/modulo";
import { criarSegredos } from "@app/servidor/segredos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let ambiente: Ambiente;
let conexoes: ReturnType<typeof criarConexoes>;
const simulado = criarClickUpSimulado();
/** Chamado a cada ida ao provedor, para a prova olhar o banco naquele instante. */
let observar: (() => Promise<void>) | null = null;
const transportar: typeof simulado.transportar = async (...pedido) => {
  await observar?.();
  return simulado.transportar(...pedido);
};
const tokens = new Map<Id, string>();
const contas = async (contexto: Contexto) =>
  (await conexoesParaIa(contexto))
    .filter((item) => item.servico === "clickup" && item.permissoes.includes("consultar_tarefas"))
    .map((item) => ({ id: item.id, nome: item.rotulo }));
const autorizadas = async (contexto: Contexto) => (await contas(contexto)).map(({ id }) => id);
const ids = { novo: () => ambiente.novoId() };
const clickup = criarClickupNoServidor(autorizadas, {
  ids,
  transportar,
  contas,
  portas: {
    servicoValido: async (contexto, id) => (await autorizadas(contexto)).includes(id),
    geracaoDoConteudo: (contexto, alvo) => conexoes.geracaoDoConteudo(contexto, alvo),
    publicarConteudo: (...args) => conexoes.publicarConteudo(...args),
    async comAcessoDoConector(ler: Ler, alvo, usar) {
      const geracao = await ler((contexto) => conexoes.geracaoDoConteudo(contexto, alvo));
      const token = tokens.get(alvo.conexao);
      if (geracao === null || !token) return false;
      await usar(token, geracao);
      return true;
    },
    informarRevogacao: (contexto, id, geracao) =>
      conexoes.informarOcorrencia(contexto, id, geracao, {
        tipo: "perdeu_autorizacao",
        motivo: "revogada",
      }),
  },
});

beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, clickup],
    conta: contaNoServidor,
  });
  conexoes = criarConexoes({
    banco: ambiente.banco,
    conta: contaNoServidor,
    provedores: [],
    segredos: criarSegredos(null),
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

const tarefa = (i: number, extra: Partial<TarefaSimuladaClickUp> = {}): TarefaSimuladaClickUp => ({
  id: `t${i}`,
  name: `Etapa ${i}`,
  space: { id: "espaco" },
  list: { id: "lista", name: "Campanha" },
  status: { status: "Em revisão", type: "custom" },
  assignees: [{ id: "outra", username: "Pessoa Sintética" }],
  url: `https://app.clickup.com/t/t${i}`,
  ...extra,
});
const conta = (tasks: TarefaSimuladaClickUp[]): DadosSimuladosClickUp => ({
  workspace: "sintetico",
  identidade: "minha",
  spaces: [{ id: "espaco", name: "Espaço" }],
  folders: {},
  lists: { espaco: [{ id: "lista", name: "Campanha" }] },
  tasks,
});

/** Conexão ativa e catálogo com o espaço escolhido, como a tela de escolha deixa. */
async function conectar(p: Pessoa, conteudo: DadosSimuladosClickUp) {
  const id = ambiente.novoId();
  const token = `token-sintetico-${id}`;
  tokens.set(id, token);
  simulado.registrar(token, conteudo);
  const agora = ambiente.relogio.agora();
  await ambiente.comoAdmin(
    "INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel) VALUES ($1,$2,'clickup',$3,'Conta sintética',$4,$4,'web')",
    [p.titular, id, id, agora],
  );
  await ambiente.comoAdmin(
    "INSERT INTO connection_permissions (owner_id,connection_id,permission) VALUES ($1,$2,'consultar_tarefas')",
    [p.titular, id],
  );
  await ambiente.comoAdmin(
    "INSERT INTO clickup_catalog (owner_id,id,connection_id,workspace_id,kind,external_id,space_id,name,selected,changed_at,changed_channel) VALUES ($1,$2,$3,'sintetico','space','espaco','espaco','Espaço',true,$4,'web')",
    [p.titular, ambiente.novoId(), id, agora],
  );
  return { id, token };
}

async function pedir(p: Pessoa, nome: string, corpo: unknown) {
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/${nome}`, {
      method: "POST",
      headers: { ...p.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(corpo),
    }),
  );
  return { status: resposta.status, corpo: await resposta.json() };
}
const procurar = async (p: Pessoa, termo: string, continuar?: string) =>
  respostaDaBusca.parse(
    (await pedir(p, "procurarNoClickUp", { termo, ...(continuar && { continuar }) })).corpo.data,
  );
const abrir = (p: Pessoa, identificador: string) => pedir(p, "tarefaNoClickUp", { identificador });

async function guardado(p: Pessoa) {
  const linhas = await ambiente.comoAdmin(
    `SELECT (SELECT count(*) FROM clickup_task_links WHERE owner_id=$1)
          + (SELECT count(*) FROM clickup_task_access WHERE owner_id=$1)
          + (SELECT count(*) FROM clickup_load_items WHERE owner_id=$1) AS total`,
    [p.titular],
  );
  return Number(linhas[0]?.total);
}

const muitas = () => Array.from({ length: 201 }, (_, i) => tarefa(i));

describe("encontrar sem trazer", () => {
  it("entre 201 itens, acha a última pelo título e pelo identificador, e nada é gravado", async () => {
    const p = await pessoa();
    await conectar(p, conta([...muitas(), tarefa(999, { name: "Revisão de orçamento" })]));

    const achado = await procurar(p, "revisao de ORCAMENTO");
    expect(achado).toMatchObject({ parcial: false, continuar: null, paginas: 3 });
    expect(achado.tarefas).toEqual([
      expect.objectContaining({
        id: "t999",
        conta: "Conta sintética",
        espaco: "Espaço",
        lista: "Campanha",
        situacao: "Em revisão",
        responsaveis: ["Pessoa Sintética"],
      }),
    ]);
    const detalhe = respostaDaTarefaDoClickUp.parse((await abrir(p, "t200")).corpo.data);
    expect(detalhe.tarefa).toMatchObject({ titulo: "Etapa 200" });
    expect(await guardado(p)).toBe(0);
  });

  it("o provedor nunca é chamado com transação aberta", async () => {
    const p = await pessoa();
    await conectar(p, conta([tarefa(1)]));
    const abertas: number[] = [];
    observar = async () => {
      const linhas = await ambiente.comoAdmin(
        "SELECT count(*) AS total FROM pg_stat_activity WHERE datname=current_database() AND state LIKE 'idle in transaction%'",
      );
      abertas.push(Number(linhas[0]?.total));
    };
    try {
      await procurar(p, "etapa");
      expect((await abrir(p, "t1")).status).toBe(200);
    } finally {
      observar = null;
    }
    expect(abertas.length).toBeGreaterThan(1);
    expect(abertas.filter((total) => total > 0)).toEqual([]);
  });

  it("na pausa da cópia a busca responde e não grava nada", async () => {
    const p = await pessoa();
    await conectar(p, conta([tarefa(1)]));
    const gravadas = async () =>
      Number(
        (await ambiente.comoAdmin("SELECT count(*) AS total FROM recovery.changes"))[0]?.total,
      );
    await ambiente.comoAdmin(
      "UPDATE recovery.copy_control SET configured = true, protection_enabled = true; UPDATE recovery.changes SET recorded_at = clock_timestamp() - interval '55 minutes'",
    );
    try {
      const antes = await gravadas();
      expect((await procurar(p, "etapa")).tarefas).toHaveLength(1);
      expect((await abrir(p, "t1")).status).toBe(200);
      expect(await gravadas()).toBe(antes);
    } finally {
      await ambiente.comoAdmin(
        "UPDATE recovery.copy_control SET configured = false, protection_enabled = false",
      );
    }
  });

  it("uma subtarefa a que a conta tem acesso também é encontrada", async () => {
    const p = await pessoa();
    await conectar(
      p,
      conta([tarefa(1), tarefa(2, { name: "Filha de outra etapa", parent: "t1" })]),
    );
    expect((await procurar(p, "filha")).tarefas).toHaveLength(1);
  });

  it("passadas dez páginas, avisa que é parcial e continua de onde parou", async () => {
    const p = await pessoa();
    const tasks = Array.from({ length: 1_050 }, (_, i) => tarefa(i));
    await conectar(p, conta(tasks));

    const primeira = await procurar(p, "etapa 1049");
    expect(primeira).toMatchObject({ parcial: true, paginas: 10, tarefas: [] });
    const resto = await procurar(p, "etapa 1049", primeira.continuar ?? undefined);
    expect(resto).toMatchObject({ parcial: false, paginas: 1, continuar: null });
    expect(resto.tarefas).toHaveLength(1);
  });

  it("no limite do provedor, devolve o que já veio e quando dá para continuar", async () => {
    const p = await pessoa();
    const { token } = await conectar(p, conta(muitas()));
    simulado.limitarDepois(token, 1, 30);

    const primeira = await procurar(p, "etapa 1");
    expect(primeira).toMatchObject({ parcial: true, paginas: 1, esperarSegundos: 30 });
    expect(primeira.tarefas.length).toBeGreaterThan(0);
    const resto = await procurar(p, "etapa 1", primeira.continuar ?? undefined);
    expect(resto).toMatchObject({ parcial: false, paginas: 2, esperarSegundos: null });
  });

  it("perdido o acesso no provedor, o detalhe some na consulta seguinte", async () => {
    const p = await pessoa();
    const { token } = await conectar(p, conta([tarefa(1)]));
    expect((await abrir(p, "t1")).status).toBe(200);
    simulado.registrar(token, conta([]));
    expect((await abrir(p, "t1")).status).toBe(404);
  });

  it("acesso retirado da conta pede para reconectar, sem dizer que a tarefa sumiu", async () => {
    const p = await pessoa();
    const { token } = await conectar(p, conta([tarefa(1)]));
    simulado.revogar(token);
    const falhas = [{ conta: "Conta sintética", motivo: "reconectar" }];
    expect((await abrir(p, "t1")).corpo.data).toMatchObject({ tarefa: null, falhas });
    expect(await procurar(p, "etapa")).toMatchObject({ parcial: true, falhas });
  });

  it("a conta de A não aparece para B", async () => {
    const a = await pessoa();
    const b = await pessoa();
    await conectar(a, conta([tarefa(1)]));
    // B também tem o ClickUp ligado: a recusa não pode vir só de falta de conexão.
    await conectar(b, conta([tarefa(2, { name: "Item de B" })]));
    expect(await procurar(b, "etapa")).toMatchObject({
      tarefas: [],
      semEspacos: false,
      falhas: [],
    });
    expect((await procurar(b, "item")).tarefas).toEqual([expect.objectContaining({ id: "t2" })]);
    const estado = () =>
      ambiente.comoAdmin("SELECT * FROM connections WHERE owner_id = $1 ORDER BY id", [a.titular]);
    vi.doMock("../servidor/montagem.ts", async (original) => ({
      ...(await original<typeof import("../servidor/montagem.ts")>()),
      api: () => ambiente.api,
    }));
    try {
      const { POST } = await import("../app/api/v1/consultas/[nome]/route.ts");
      const abrirPelaRota = async (p: Pessoa, identificador: string) => {
        const resposta = await POST(
          new Request(`${ORIGEM}/api/v1/consultas/tarefaNoClickUp`, {
            method: "POST",
            headers: { ...p.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
            body: JSON.stringify({ identificador }),
          }),
        );
        return { status: resposta.status, corpo: await resposta.json() };
      };
      const propria = await abrirPelaRota(a, "t1");
      expect(propria.status).toBe(200);
      expect(JSON.stringify(propria.corpo)).toContain("Etapa 1");
      const antes = await estado();
      const alheia = await abrirPelaRota(b, "t1");
      const ausente = await abrirPelaRota(b, "t999-inexistente");
      expect([alheia.status, alheia.corpo.error?.code]).toEqual([404, "nao_encontrado"]);
      expect([ausente.status, ausente.corpo.error?.code]).toEqual([404, "nao_encontrado"]);
      const semEco = (corpo: unknown, id: string) =>
        (JSON.stringify(corpo) ?? "")
          .replaceAll(id, "<id>")
          .replace(/"request_id":"[^"]*"/g, '"request_id":"<pedido>"');
      expect(semEco(alheia.corpo, "t1")).toBe(semEco(ausente.corpo, "t999-inexistente"));
      expect(await estado()).toEqual(antes);
    } finally {
      vi.doUnmock("../servidor/montagem.ts");
    }
  });

  it("desativado pela pessoa, o ClickUp não busca nem aceita comando", async () => {
    const p = await pessoa();
    await conectar(p, conta([tarefa(1)]));
    await ambiente.comoAdmin(
      "INSERT INTO module_settings (owner_id,id,version,module,hidden,disabled,created_at,changed_at,changed_channel) VALUES ($1,$2,1,'clickup',false,true,$3,$3,'web')",
      [p.titular, ambiente.novoId(), ambiente.relogio.agora()],
    );
    const busca = await pedir(p, "procurarNoClickUp", { termo: "etapa" });
    expect(busca.corpo.error?.code).toBe("modulo_desativado");
    const comando = await p.comando("descobrirClickUp", {
      changes: { connection_id: { next: ambiente.novoId() } },
    });
    expect(comando.corpo.error?.code).toBe("modulo_desativado");
  });

  it("a busca não aceita o termo no endereço nem pedido de outra origem", async () => {
    const p = await pessoa();
    const pelaUrl = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/procurarNoClickUp?termo=etapa`, {
        headers: p.cabecalhos,
      }),
    );
    expect(pelaUrl.status).toBe(404);
    const deFora = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/procurarNoClickUp`, {
        method: "POST",
        headers: {
          ...p.cabecalhos,
          origin: "https://fora.invalid",
          "content-type": "application/json",
        },
        body: JSON.stringify({ termo: "etapa" }),
      }),
    );
    expect(deFora.status).toBe(403);
  });
});
