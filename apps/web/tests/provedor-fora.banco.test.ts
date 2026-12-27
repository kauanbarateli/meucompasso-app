/**
 * Cada provedor fora do ar, um por vez, na montagem que o site usa (MC30-02, ADR 0135). O que a
 * pessoa já via continua lá, e tarefa e nota continuam sendo criadas. A lista sai do registro dos
 * simulados, então provedor novo entra sem caso novo. A meta de carga é da fase final.
 */
import { randomBytes } from "node:crypto";
import { aceitar } from "@app/conta/servidor";
import { documentoDoTexto } from "@app/notas/dominio";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { provedoresSimulados } from "../servidor/provedores-simulados.ts";

/** Os que não passam pelo registro de conexões. */
const DO_SERVICO = ["armazenamento", "email", "ia"];
const PROVEDORES = [...provedoresSimulados(ORIGEM).map(({ servico }) => servico), ...DO_SERVICO];
const caidos = new Set<string>();
const montados = new Set<string>();
let recusadas = 0;
const recusadasPorProvedor = new Map<string, number>();

/** Toda função do provedor passa a falhar enquanto o nome dele estiver na lista dos caídos. */
function derrubavel<T>(nome: string, alvo: T): T {
  montados.add(nome);
  if (typeof alvo === "function")
    return new Proxy(alvo, {
      apply(original, proprio, argumentos) {
        if (caidos.has(nome)) {
          recusadas += 1;
          recusadasPorProvedor.set(nome, (recusadasPorProvedor.get(nome) ?? 0) + 1);
          throw new Error("Provedor fora do ar (simulado).");
        }
        return Reflect.apply(original, proprio, argumentos);
      },
    });
  if (!alvo || typeof alvo !== "object" || Object.getPrototypeOf(alvo) !== Object.prototype)
    return alvo;
  return Object.fromEntries(
    Object.entries(alvo).map(([chave, valor]) => [chave, derrubavel(nome, valor)]),
  ) as T;
}

const diaEmSaoPaulo = (maisDias: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(
    new Date(Date.now() + maisDias * 86_400_000),
  );

let ambiente: Ambiente;
let a: Pessoa;
let instancia: ReturnType<typeof import("../servidor/montagem.ts")["montar"]>;
let antes: Map<string, { status: number; frases: string[] }>;

const cabecalhos = () => ({ ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" });

/** Toda consulta que a tela abre sem precisar escolher nada. */
const consultasSemEntrada = MODULOS.flatMap((modulo) =>
  Object.entries(modulo.consultas)
    .filter(
      ([, consulta]) =>
        !consulta.deFora &&
        !consulta.soNoAplicativo &&
        !consulta.entradaNoCorpo &&
        consulta.entrada.safeParse({}).success,
    )
    .map(([nome]) => nome),
);

async function ler(nome: string, parametros = "") {
  const resposta = await instancia.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/${nome}${parametros}`, { headers: a.cabecalhos }),
  );
  const texto = await resposta.text();
  const frases = [...new Set(texto.match(/Zircônio[^"\\]*/g) ?? [])].sort();
  return { status: resposta.status, frases };
}

async function comandar(comando: string, campos: Record<string, unknown>, extra: object = {}) {
  const changes = Object.fromEntries(
    Object.entries(campos).map(([nome, next]) => [nome, { next }]),
  );
  const resposta = await instancia.api.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: cabecalhos(),
      body: JSON.stringify(
        a.envelope(comando, { changes, created_at: new Date().toISOString(), ...extra }),
      ),
    }),
  );
  return ((await resposta.json()) as { receipt?: { result?: string } }).receipt?.result;
}

async function conectar(servico: string) {
  const inicio = await instancia.rotasDeConexao.autorizar(
    new Request(`${ORIGEM}/api/conexoes/${servico}/autorizar`, {
      method: "POST",
      headers: cabecalhos(),
      body: "{}",
    }),
    servico,
  );
  const { data } = (await inicio.json()) as { data: { endereco: string } };
  const provedor = instancia.simulados.find((item) => item.servico === servico);
  if (!provedor) throw new Error(`Sem simulado: ${servico}`);
  const volta = provedor.autorizador.decidir(data.endereco, {
    conta: { id: "conta-1", rotulo: "Conta sintética" },
  });
  const retorno = await instancia.rotasDeConexao.retorno(
    new Request(volta, { headers: { cookie: a.cookie } }),
    servico,
  );
  expect(retorno.headers.get("location")).toContain("resultado=conectado");
}

/** Traz para agora o que estava marcado para depois, e roda. */
async function rodarTrabalhos() {
  await ambiente.comoAdmin("UPDATE jobs SET run_at = now() WHERE owner_id = $1", [a.titular]);
  await instancia.executor.executar();
}

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  a = await ambiente.pessoa();
  await aceitar(ambiente.banco, a.titular, textosAtuais());

  const { host, port, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://app_service@${host}:${port}/${database}`);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("CONEXOES_CHAVES", `1:${randomBytes(32).toString("base64")}`);
  vi.resetModules();
  vi.doMock("next/server", async (original) => ({
    ...(await original<object>()),
    after: () => {},
  }));
  vi.doMock("@app/conectores/email", async (original) => {
    const real = await original<typeof import("@app/conectores/email")>();
    return { ...real, simularEnvioDeEmail: () => derrubavel("email", real.simularEnvioDeEmail()) };
  });
  vi.doMock("@app/conectores/simulador-ia", async (original) => {
    const real = await original<typeof import("@app/conectores/simulador-ia")>();
    return { ...real, criarIaSimulada: () => derrubavel("ia", real.criarIaSimulada()) };
  });
  vi.doMock("../servidor/armazenamento.ts", async (original) => {
    const real = await original<typeof import("../servidor/armazenamento.ts")>();
    return {
      ...real,
      criarArmazenamentoDaWeb: (...args: Parameters<typeof real.criarArmazenamentoDaWeb>) => {
        const criado = real.criarArmazenamentoDaWeb(...args);
        return criado && { ...criado, porta: derrubavel("armazenamento", criado.porta) };
      },
    };
  });

  const [simulados, registro, google, conexoes, montagem] = await Promise.all([
    import("../servidor/provedores-simulados.ts"),
    import("../servidor/registro-provedores.ts"),
    import("@app/conectores/google/simulador"),
    import("@app/conexoes/servidor"),
    import("../servidor/montagem.ts"),
  ]);
  registro.instalarProvedoresDeDesenvolvimento((origem) => {
    // O Google dos percursos não tem evento nenhum: aqui ele tem um bloco para continuar à vista.
    const comEventos = google.criarGoogleSimulado({
      endereco: `${origem}/simulacao-conexoes/google`,
      calendarios: () => [{ id: "agenda", nome: "Agenda" }],
      eventos: () => [
        {
          id: "externo",
          summary: "Zircônio: bloco externo",
          start: { date: diaEmSaoPaulo(0) },
          end: { date: diaEmSaoPaulo(1) },
        },
      ],
    });
    return [
      ...simulados.provedoresSimulados(origem).filter(({ servico }) => servico !== "google"),
      {
        ...conexoes.provedorDoGoogle(comEventos, comEventos.transportar),
        autorizador: comEventos,
      },
    ].map((provedor) => derrubavel(provedor.servico, provedor));
  });
  instancia = montagem.montar(() => {});

  expect(
    await comandar("criarTarefa", {
      title: "Zircônio: tarefa de hoje",
      description: "Sintética",
      due_on: diaEmSaoPaulo(0),
    }),
  ).toBe("applied");
  expect(
    await comandar("criarNota", {
      title: "Zircônio: nota",
      content: documentoDoTexto("Zircônio"),
      notebook_id: null,
    }),
  ).toBe("applied");

  await conectar("clickup");
  // A consulta por identificador precisa da permissão de leitura, sem depender da tela de ajustes.
  await ambiente.comoAdmin(
    `INSERT INTO connection_permissions (owner_id, connection_id, permission)
     SELECT owner_id, id, 'consultar_tarefas' FROM connections
      WHERE owner_id = $1 AND service = 'clickup'
     ON CONFLICT DO NOTHING`,
    [a.titular],
  );
  await conectar("google");
  await instancia.executor.executar();
  const [calendario] = await ambiente.comoAdmin<{ id: string; connection_id: string }>(
    "SELECT id, connection_id FROM google_calendars WHERE owner_id = $1",
    [a.titular],
  );
  expect(
    await comandar(
      "escolherCalendarioDoGoogle",
      {},
      {
        entity_id: calendario?.id,
        observed_version: 1,
        changes: { visible: { seen: false, next: true } },
      },
    ),
  ).toBe("applied");
  await ler("eventosDoGoogle", `?conexao=${calendario?.connection_id}`);
  await rodarTrabalhos();

  antes = new Map();
  for (const nome of consultasSemEntrada) antes.set(nome, await ler(nome));
  const vistas = [...antes.values()].flatMap(({ frases }) => frases);
  // Sem isto a comparação não provaria nada.
  expect(vistas).toContain("Zircônio: tarefa de hoje");
  expect(antes.get("agendaDoPainel")?.frases).toContain("Zircônio: bloco externo");
}, 300_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await ambiente?.fechar();
});

it("com Google e ClickUp indisponíveis ao mesmo tempo, o conteúdo próprio continua acessível", async () => {
  caidos.clear();
  caidos.add("google");
  caidos.add("clickup");
  const antesDoGoogle = recusadasPorProvedor.get("google") ?? 0;
  const antesDoClickup = recusadasPorProvedor.get("clickup") ?? 0;
  try {
    await rodarTrabalhos();
    const externa = await instancia.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/tarefaNoClickUp`, {
        method: "POST",
        headers: cabecalhos(),
        body: JSON.stringify({ identificador: "tarefa-sintetica" }),
      }),
    );
    // A leitura externa pode responder com falha parcial, mas não pode derrubar a API.
    expect(externa.status).toBe(200);
    expect(recusadasPorProvedor.get("google") ?? 0).toBeGreaterThan(antesDoGoogle);
    expect(recusadasPorProvedor.get("clickup") ?? 0).toBeGreaterThan(antesDoClickup);
    for (const nome of ["tarefasDeHoje", "notas", "rotinaDeHabitos"]) {
      const anterior = antes.get(nome);
      if (!anterior) throw new Error(`Consulta local sem retrato: ${nome}`);
      const agora = await ler(nome);
      expect(agora.status, nome).toBe(anterior.status);
      expect(agora.frases, nome).toEqual(expect.arrayContaining(anterior.frases));
    }
    expect(
      await comandar("criarTarefa", {
        title: "Zircônio: tarefa com provedores fora",
        description: "Sintética",
        due_on: null,
      }),
    ).toBe("applied");
    expect(
      await comandar("criarNota", {
        title: "Zircônio: nota com provedores fora",
        content: documentoDoTexto("Zircônio"),
        notebook_id: null,
      }),
    ).toBe("applied");
  } finally {
    caidos.clear();
  }
}, 120_000);

it.each(PROVEDORES)(
  "com %s fora do ar, o que se via continua lá e dá para registrar",
  async (nome) => {
    expect([...montados]).toContain(nome);
    caidos.clear();
    caidos.add(nome);
    const recusadasAntes = recusadas;
    try {
      // A fila tenta falar com o provedor, falha e não derruba o resto.
      await rodarTrabalhos();
      for (const [consulta, visto] of antes) {
        const agora = await ler(consulta);
        expect(agora.status, consulta).toBe(visto.status);
        expect(agora.frases, consulta).toEqual(expect.arrayContaining(visto.frases));
      }
      expect(
        await comandar("criarTarefa", {
          title: `Zircônio: tarefa sem ${nome}`,
          description: "Sintética",
          due_on: null,
        }),
      ).toBe("applied");
      expect(
        await comandar("criarNota", {
          title: `Zircônio: nota sem ${nome}`,
          content: documentoDoTexto("Zircônio"),
          notebook_id: null,
        }),
      ).toBe("applied");
      // O calendário é o que sincroniza sozinho: aqui a falha tem de ter acontecido de fato.
      if (nome === "google") expect(recusadas).toBeGreaterThan(recusadasAntes);
    } finally {
      caidos.clear();
    }
  },
  120_000,
);
