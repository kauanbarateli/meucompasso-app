import { randomBytes } from "node:crypto";
import { aceitar } from "@app/conta/servidor";
import { criarApi, type Diagnostico } from "@app/servidor/api";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, comConfigurados, MODULOS } from "../servidor/montagem.ts";
import { MODULOS_DE_TRABALHO_INVENTARIADOS } from "./inventario-de-trabalhos-mc30.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
beforeEach(async () => {
  a = await ambiente.pessoa();
  // O serviço montado pelo aplicativo só atende quem aceitou os textos (LG-03).
  await aceitar(ambiente.banco, a.titular, textosAtuais());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
afterAll(() => ambiente?.fechar());

/** A montagem de produção, como o Next a carrega, ligada com o papel indicado. */
async function montagemCom(
  papel: string,
  injetarRegistro = true,
  enviarAlerta?: import("@app/servidor/diagnostico").EnviarAlerta,
) {
  const { host, port, database } = ambiente.configuracao(papel);
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${papel}@${host}:${port}/${database}`);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  // Nas suítes, a sessão e o recibo usam o mesmo segredo sintético.
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  const registros: Diagnostico[] = [];
  vi.resetModules();
  const criarExecutor = vi.spyOn(await import("@app/servidor/trabalhos"), "criarExecutor");
  const { montar } = await import("../servidor/montagem.ts");
  const instancia = montar(
    injetarRegistro ? (registro) => registros.push(registro) : undefined,
    enviarAlerta,
  );
  const chamar = (caminho: string, init: RequestInit = {}) =>
    instancia.api.tratar(
      new Request(`${ORIGEM}${caminho}`, {
        ...init,
        headers: { ...a.cabecalhos, ...init.headers },
      }),
    );
  return { chamar, registros, criarExecutor, instancia };
}

const LISTA = "/api/v1/consultas/listaDeTarefas";

describe("montagem do serviço", () => {
  it("a referência do diagnóstico fica fora da API e da exportação da conta", async () => {
    const [conta] = await ambiente.comoAdmin<{ referencia: string }>(
      "SELECT diagnostic_ref AS referencia FROM accounts WHERE owner_id = $1",
      [a.titular],
    );
    const referencia = conta?.referencia;
    expect(referencia).toMatch(/^[a-f0-9-]{36}$/);
    const { chamar, registros } = await montagemCom("app_service");
    expect(await (await chamar("/api/v1/consultas/minhaConta")).text()).not.toContain(referencia);
    expect(JSON.stringify(registros)).not.toContain(referencia);

    const exportado = await ambiente.banco.lerComoPessoa(a.titular, async (banco) => {
      const dados = await CONTA.ler(banco, a.titular);
      if (!dados) throw new Error("Conta sintética ausente.");
      return CONTA.dadosDaConta.exportar({
        banco,
        titular: a.titular,
        fuso: dados.fuso,
        agora: ambiente.fontes.relogio.agora(),
      });
    });
    expect(JSON.stringify(exportado)).not.toContain(referencia);
    expect(JSON.stringify(exportado)).not.toContain("diagnostic_ref");
  });

  it("atende com o papel do serviço", async () => {
    const { chamar } = await montagemCom("app_service");

    expect((await chamar(LISTA)).status).toBe(200);
  });

  it("atende a consulta de conexões pela montagem do site", async () => {
    const { chamar } = await montagemCom("app_service");

    const resposta = await chamar("/api/v1/consultas/contasConectadas");

    expect(resposta.status).toBe(200);
    await expect(resposta.json()).resolves.toMatchObject({
      data: { conexoes: [], conectando: [] },
    });
  });

  it("registra o Google só quando há configuração, sem consultar o provedor ao listar conexões", async () => {
    vi.stubEnv("CONEXOES_CHAVES", `1:${randomBytes(32).toString("base64")}`);
    vi.stubEnv("GOOGLE_CLIENT_ID", "cliente-sintetico");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "segredo-sintetico");
    const transportar = vi.fn(() => Promise.reject(new Error("A montagem não fala com o Google.")));
    vi.stubGlobal("fetch", transportar);
    try {
      const { chamar } = await montagemCom("app_service");
      const resposta = await chamar("/api/v1/consultas/contasConectadas");
      expect(resposta.status).toBe(200);
      await expect(resposta.json()).resolves.toMatchObject({
        data: { servicos: [{ servico: "google", nome: "Google", descricao: "Agenda" }] },
      });
      expect(transportar).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("as conversas do assistente não atravessam contas nem são acessíveis de fora", async () => {
    const b = await ambiente.pessoa();
    const deA = ambiente.novoId();
    const deB = ambiente.novoId();
    for (const [pessoa, id, pergunta] of [
      [a, deA, "Pergunta da primeira conta"],
      [b, deB, "Pergunta da segunda conta"],
    ] as const) {
      await ambiente.comoAdmin(
        `INSERT INTO assistant_conversations
        (owner_id,id,question,state,response,created_at,changed_at,changed_channel)
        VALUES ($1,$2,$3,'respondida','{"texto":"Resposta sintética","referencias":[],"contagem":null}',now(),now(),'assistente')`,
        [pessoa.titular, id, pergunta],
      );
    }
    const { chamar, criarExecutor } = await montagemCom("app_service");
    const lida = await chamar("/api/v1/consultas/conversasDoAssistente");
    expect(lida.status).toBe(200);
    const texto = await lida.text();
    expect(texto).toContain("Pergunta da primeira conta");
    expect(texto).not.toContain("Pergunta da segunda conta");
    const envelope = a.envelope("apagarConversaDoAssistente", {
      entity_id: deB,
      observed_version: 1,
    });
    const apagar = () =>
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(
          a.envelope("apagarConversaDoAssistente", { entity_id: deA, observed_version: 1 }),
        ),
      });
    const tentativa = await chamar("/api/v1/comandos", {
      method: "POST",
      headers: { origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(envelope),
    });
    const recibo = await tentativa.json();
    expect(recibo.receipt?.result).not.toBe("applied");
    const configurados = criarExecutor.mock.calls[0]?.[0].modulos ?? [];
    const deFora = criarApi({
      ...ambiente.fontes,
      modulos: configurados,
      sessoes: {
        sessaoDe: async () => ({
          titular: a.titular,
          canal: "agente",
          cliente: "sintetico",
          doAplicativo: false,
          capacidades: "todas" as const,
        }),
      },
    });
    const pergunta = await deFora.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/perguntaLivre`, {
        method: "POST",
        headers: { origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ id: ambiente.novoId(), pergunta: "Pergunta sintética" }),
      }),
    );
    expect(pergunta.status).not.toBe(200);
    expect(
      (await deFora.tratar(new Request(`${ORIGEM}/api/v1/consultas/conversasDoAssistente`))).status,
    ).not.toBe(200);
    const apagadaDeFora = await deFora.tratar(apagar());
    if (apagadaDeFora.status === 200)
      expect((await apagadaDeFora.json()).receipt?.result).not.toBe("applied");
    expect(
      await ambiente.comoAdmin(
        "SELECT id FROM assistant_conversations WHERE owner_id=$1 AND id=$2",
        [a.titular, deA],
      ),
    ).toEqual([{ id: deA }]);
    expect(
      await ambiente.comoAdmin(
        "SELECT id FROM assistant_conversations WHERE owner_id=$1 AND id=$2",
        [b.titular, deB],
      ),
    ).toEqual([{ id: deB }]);
  });

  it("a pergunta do registro padrão fica indisponível sem fornecedor e não cria conversa", async () => {
    const id = ambiente.novoId();
    const resposta = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/perguntaLivre`, {
        method: "POST",
        headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ id, pergunta: "Pergunta sintética" }),
      }),
    );
    expect(resposta.status).toBe(200);
    expect((await resposta.json()).data).toEqual({ situacao: "indisponivel" });
    expect(
      await ambiente.comoAdmin(
        "SELECT id FROM assistant_conversations WHERE owner_id=$1 AND id=$2",
        [a.titular, id],
      ),
    ).toEqual([]);
  });

  it("entrega a IA indisponível e as fontes desligadas na montagem padrão", async () => {
    // Fora de produção há um fornecedor simulado. O publicado nunca pode ter um de mentira.
    vi.stubEnv("NODE_ENV", "production");
    const { chamar } = await montagemCom("app_service");
    const resposta = await chamar("/api/v1/consultas/ajustesDeIa");
    expect(resposta.status).toBe(200);
    await expect(resposta.json()).resolves.toMatchObject({
      data: {
        provider: null,
        retention: null,
        status: "indisponivel",
        sources: [
          { source: { module: "tarefas" }, authorized: false },
          { source: { module: "notas" }, authorized: false },
          { source: { module: "reunioes" }, authorized: false },
          { source: { module: "biblioteca" }, authorized: false },
          { source: { module: "arquivos" }, authorized: false },
        ],
      },
    });
  });

  it("registra as operações de todos os módulos na API do site e no executor", async () => {
    vi.stubEnv("COFRE_CONTAS_DE_TESTE", a.titular);
    const { chamar, registros, criarExecutor } = await montagemCom("app_service");

    const leitura = await chamar("/api/v1/consultas/leituraAtual");
    expect.soft(leitura.status).toBe(200);

    for (const modulo of MODULOS) {
      for (const [nome, consulta] of Object.entries(modulo.consultas)) {
        await chamar(
          `/api/v1/consultas/${nome}`,
          consulta.entradaNoCorpo
            ? {
                method: "POST",
                headers: { origin: ORIGEM, "content-type": "application/json" },
                body: "{}",
              }
            : undefined,
        );
        // Uma consulta registrada pode responder 404 se os dados pedidos não existirem.
        expect
          .soft(
            registros.some((registro) => registro.evento === "consulta" && registro.nome === nome),
            nome,
          )
          .toBe(true);
      }
      for (const nome of Object.keys(modulo.comandos)) {
        await chamar("/api/v1/comandos", {
          method: "POST",
          headers: { origin: ORIGEM, "content-type": "application/json" },
          body: JSON.stringify({
            contract: "sync/v1",
            command: nome,
            operation_id: ambiente.novoId(),
            entity_id: ambiente.novoId(),
            observed_version: null,
            after: null,
            changes: {},
            created_at: "2026-12-26T12:00:00Z",
          }),
        });
        expect
          .soft(
            registros.some((registro) => registro.evento === "comando" && registro.nome === nome),
            nome,
          )
          .toBe(true);
      }
    }

    const configurados = criarExecutor.mock.calls[0]?.[0].modulos ?? [];
    const operacoes = (modulos: typeof configurados) =>
      modulos.map(({ id, consultas, comandos }) => ({
        id,
        consultas: Object.keys(consultas),
        comandos: Object.keys(comandos),
      }));
    expect(operacoes(configurados)).toEqual(operacoes(MODULOS));
  });

  it("os módulos com trabalho na montagem real entram no inventário entre contas", async () => {
    // No Next, a instrumentação instala o cadastro; o teste chama o mesmo caminho explicitamente.
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("CONEXOES_CHAVES", `1:${Buffer.alloc(32, 7).toString("base64")}`);
    const chaveDoRegistro = Symbol.for("@app/web/registro-provedores");
    const registroAnterior = Object.getOwnPropertyDescriptor(globalThis, chaveDoRegistro);
    const fetchExterno = vi.fn(() => Promise.reject(new Error("Chamada externa não esperada.")));
    vi.stubGlobal("fetch", fetchExterno);
    try {
      const { register } = await import("../instrumentation.desenvolvimento.ts");
      await register();
      const { provedoresDeDesenvolvimento } = await import("../servidor/registro-provedores.ts");
      const clickup = provedoresDeDesenvolvimento(ORIGEM).find(
        ({ servico }) => servico === "clickup",
      );
      expect(clickup?.transportarClickUp).toEqual(expect.any(Function));

      const { criarExecutor, instancia } = await montagemCom("app_service");
      const indice = criarExecutor.mock.results.findIndex(
        ({ value }) => value === instancia.executor,
      );
      expect(indice).toBeGreaterThanOrEqual(0);
      const configurados = criarExecutor.mock.calls[indice]?.[0].modulos;
      if (!configurados) throw new Error("Executor da montagem não foi registrado.");
      const comTrabalho = configurados
        .filter(({ trabalho }) => trabalho)
        .map(({ id }) => id)
        .sort();
      expect(comTrabalho).toEqual([...MODULOS_DE_TRABALHO_INVENTARIADOS].sort());
      expect(comTrabalho).toEqual(
        expect.arrayContaining(["arquivos", "assistente", "clickup", "exportacao"]),
      );
      expect(fetchExterno).not.toHaveBeenCalled();
    } finally {
      if (registroAnterior) Object.defineProperty(globalThis, chaveDoRegistro, registroAnterior);
      else Reflect.deleteProperty(globalThis, chaveDoRegistro);
      vi.unstubAllGlobals();
    }
  });

  it("troca os módulos pelos ids e recusa um substituto fora do registro", () => {
    const conta = MODULOS.find((modulo) => modulo.id === "conta");
    const arquivos = MODULOS.find((modulo) => modulo.id === "arquivos");
    if (!conta || !arquivos) throw new Error("Conta ou Arquivos não registrados.");
    const contaConfigurada = { ...conta };
    const arquivosConfigurados = { ...arquivos };
    const resultado = comConfigurados(MODULOS, [arquivosConfigurados, contaConfigurada]);

    expect(resultado.map(({ id }) => id)).toEqual(MODULOS.map(({ id }) => id));
    for (const modulo of resultado) {
      const esperado =
        modulo.id === "conta"
          ? contaConfigurada
          : modulo.id === "arquivos"
            ? arquivosConfigurados
            : MODULOS.find((original) => original.id === modulo.id);
      expect(modulo).toBe(esperado);
    }
    expect(() => comConfigurados(MODULOS, [{ ...conta, id: "desconhecido" }])).toThrow(
      "Módulo configurado fora de MODULOS: desconhecido.",
    );
  });

  it.each(["app_migrator", "postgres"])(
    "com o papel %s, recusa antes de a identidade consultar o banco",
    async (papel) => {
      // Sessão apagada: se a identidade chegasse a procurar, responderia 401.
      await ambiente.comoAdmin('DELETE FROM identity.session WHERE "userId" = $1', [a.titular]);
      const { chamar, registros } = await montagemCom(papel);

      const resposta = await chamar(LISTA);

      expect(resposta.status).toBe(503);
      // O registro diz a causa a quem opera, sem conteúdo nenhum.
      expect(registros).toMatchObject([
        { codigo: "indisponivel", falha: { tipo: "PapelRecusado" } },
      ]);
    },
  );

  it("avisa no processo sobre papel privilegiado mesmo com a guarda ligada", async () => {
    vi.stubEnv("DIAGNOSTICO_ATIVO", "1");
    const saida = vi.spyOn(console, "error").mockImplementation(() => {});
    const enviarAlerta = vi.fn();
    const { chamar, instancia } = await montagemCom("app_migrator", false, enviarAlerta);
    const resposta = await chamar(LISTA);
    expect(resposta.status).toBe(503);
    expect(instancia.api.contadores().semSessao).toBe(1);
    expect(saida).toHaveBeenCalledOnce();
    const registro = JSON.parse(String(saida.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(registro).toMatchObject({
      codigo: "indisponivel",
      canal: null,
      falha: { tipo: "PapelRecusado", sqlstate: null },
    });
    expect(JSON.stringify(registro)).not.toContain(a.titular);
    expect(JSON.stringify(registro)).not.toContain(a.cookie);
    await vi.waitFor(() =>
      expect(enviarAlerta).toHaveBeenCalledWith({
        codigo: "banco_indisponivel",
        contagem: 1,
        horario: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
      }),
    );
  });

  it("a visita alerta sobre papel recusado mesmo sem gravar no banco, e a sonda só testa a página", async () => {
    vi.stubEnv("DIAGNOSTICO_ATIVO", "1");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const enviarAlerta = vi.fn();
    const { chamar } = await montagemCom("app_migrator", false, enviarAlerta);
    const antes = await ambiente.comoAdmin<{ total: number }>(
      "SELECT count(*)::int AS total FROM operation_diagnostics.alerts",
    );
    expect((await chamar(LISTA)).status).toBe(503);
    await vi.waitFor(() =>
      expect(enviarAlerta).toHaveBeenCalledExactlyOnceWith({
        codigo: "banco_indisponivel",
        contagem: 1,
        horario: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
      }),
    );
    const { GET } = await import("../app/api/operacao/vivo/route.ts");
    expect((await GET()).status).toBe(204);
    expect(
      await ambiente.comoAdmin("SELECT count(*)::int AS total FROM operation_diagnostics.alerts"),
    ).toEqual(antes);
  });

  it("entrega à primeira pintura a conta da sessão", async () => {
    await montagemCom("app_service");
    const { consultarNaPagina } = await import("../servidor/pagina.ts");

    await expect(consultarNaPagina("tarefasDeHoje", a.cookie)).resolves.toMatchObject({
      situacao: "pronta",
      conta: a.titular,
    });
    await expect(consultarNaPagina("tarefasDeHoje", null)).resolves.toEqual({
      situacao: "sem_sessao",
    });
  });

  it("não trata a falha do serviço como sessão perdida na primeira pintura", async () => {
    await montagemCom("app_migrator");
    const { consultarNaPagina } = await import("../servidor/pagina.ts");

    await expect(consultarNaPagina("tarefasDeHoje", a.cookie)).resolves.toEqual({
      situacao: "indisponivel",
    });
  });
});

it("a falha ao ler a sessão avisa durante a visita sem consultar o banco para alertar", async () => {
  const enviarAlerta = vi.fn();
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { montarDiagnostico } = await import("../servidor/diagnostico.ts");
  const { criarApi } = await import("@app/servidor/api");
  const diagnostico = montarDiagnostico({
    connectionString: "postgresql://localhost/nao-usado",
    modulos: MODULOS,
    relogio: ambiente.relogio,
    enviarAlerta,
  });
  const api = criarApi({
    ...ambiente.fontes,
    sessoes: {
      sessaoDe: async () => {
        throw new Error("MARCADOR-PRIVADO");
      },
    },
    registrarFalhaDePapel: diagnostico.registrarFalhaDePapel,
  });
  const resposta = await api.tratar(new Request(`${ORIGEM}${LISTA}`));
  expect(resposta.status).toBe(503);
  await vi.waitFor(() =>
    expect(enviarAlerta).toHaveBeenCalledExactlyOnceWith({
      codigo: "sessao_indisponivel",
      contagem: 1,
      horario: ambiente.relogio.agora(),
    }),
  );
  expect(JSON.stringify(enviarAlerta.mock.calls)).not.toContain("MARCADOR-PRIVADO");
});
