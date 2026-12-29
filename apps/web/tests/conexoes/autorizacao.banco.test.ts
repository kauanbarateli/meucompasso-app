/** Do pedido ao retorno: o que vale uma vez, o que é recusado e o que fica guardado. */
import type { Id } from "@app/base/identificadores";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AGENDA, type Bancada, conta, montarBancada, type Pessoa, TAREFAS } from "./apoio.ts";

let bancada: Bancada;
let a: Pessoa;
beforeAll(async () => {
  bancada = await montarBancada();
});
afterAll(() => bancada?.fechar());
const nova = async () => {
  a = await bancada.pessoa();
  return a;
};
const comoAdmin = <T = Record<string, unknown>>(texto: string, valores?: unknown[]) =>
  bancada.ambiente.comoAdmin<T>(texto, valores);
const conexoesDe = (pessoa: Pessoa) =>
  comoAdmin<{ id: string; service: string; status: string; generation: number }>(
    "SELECT id, service, status, generation FROM connections WHERE owner_id = $1 ORDER BY 2, 1",
    [pessoa.titular],
  );

describe("o pedido de autorização", () => {
  it("leva estado e PKCE ao provedor, e o banco não guarda nenhum dos dois em claro", async () => {
    const pessoa = await nova();

    const endereco = new URL(await bancada.abrir(pessoa, AGENDA));

    const { searchParams: p } = endereco;
    expect(p.get("code_challenge_method")).toBe("S256");
    expect(p.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(p.get("state")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(p.get("scope")).toBe("eventos.ler eventos.mudar");
    const [pedido] = await comoAdmin<{ state_hash: Buffer; expires_at: Date; created_at: Date }>(
      "SELECT state_hash, created_at, expires_at FROM connection_requests WHERE owner_id = $1",
      [pessoa.titular],
    );
    expect(pedido?.state_hash.includes(Buffer.from(p.get("state") as string))).toBe(false);
    expect(Number(pedido?.expires_at) - Number(pedido?.created_at)).toBe(10 * 60_000);
  });

  it("exige a origem do aplicativo e a conta da sessão para iniciar", async () => {
    const pessoa = await nova();
    const outra = await bancada.pessoa();
    expect(
      (await bancada.iniciarNaApi(pessoa, AGENDA, undefined, "https://fora.invalid")).status,
    ).toBe(403);
    expect((await bancada.iniciarNaApi({ ...pessoa, titular: outra.titular }, AGENDA)).status).toBe(
      401,
    );
    expect((await bancada.iniciarNaApi({ ...pessoa, cookie: "" }, AGENDA)).status).toBe(401);
    expect((await bancada.contas(pessoa)).conectando).toEqual([]);
  });

  it("a rota não autoriza reconexão alheia nem distingue id inexistente", async () => {
    const pessoa = await nova();
    const outra = await bancada.pessoa();
    const { conexao } = await bancada.conectar(outra, AGENDA);
    if (!conexao) throw new Error("A conexão sintética não foi criada.");
    const antes = await conexoesDe(outra);
    vi.doMock("../../servidor/montagem.ts", async (original) => ({
      ...(await original<typeof import("../../servidor/montagem.ts")>()),
      montagem: () => ({ rotasDeConexao: bancada.rotas }),
    }));
    try {
      const { POST } = await import("../../app/api/conexoes/[servico]/autorizar/route.ts");
      const pedir = (reconectar: Id) =>
        POST(
          new Request(`http://localhost:3000/api/conexoes/${AGENDA}/autorizar`, {
            method: "POST",
            headers: {
              cookie: pessoa.cookie,
              origin: "http://localhost:3000",
              "x-app-account": pessoa.titular,
              "content-type": "application/json",
            },
            body: JSON.stringify({ reconectar }),
          }),
          { params: Promise.resolve({ servico: AGENDA }) },
        );
      const alheia = await pedir(conexao);
      const ausente = await pedir(bancada.ambiente.novoId());
      expect(alheia.status).toBe(ausente.status);
      expect(await alheia.text()).toBe(await ausente.text());
      expect(await conexoesDe(outra)).toEqual(antes);
    } finally {
      vi.doUnmock("../../servidor/montagem.ts");
    }
  });

  it("recusa serviço que não está registrado", async () => {
    const pessoa = await nova();
    expect((await bancada.iniciarNaApi(pessoa, "outro")).status).toBe(404);
  });
});

describe("o retorno", () => {
  it("volta a Ajustes sem propagar código, estado ou endereço do provedor", async () => {
    const pessoa = await nova();
    const volta = bancada.agenda.decidir(await bancada.abrir(pessoa, AGENDA), { conta: conta() });
    const resposta = await bancada.voltarNaApi(pessoa, AGENDA, volta);
    const destino = new URL(resposta.headers.get("location") as string);
    expect(resposta.status).toBe(303);
    expect(resposta.headers.get("cache-control")).toBe("no-store");
    expect(resposta.headers.get("referrer-policy")).toBe("no-referrer");
    expect(destino.pathname).toBe("/ajustes/conexoes");
    expect(Object.fromEntries(destino.searchParams)).toEqual({
      conexao: expect.any(String),
      resultado: "conectado",
    });
    expect(await resposta.text()).toBe("");
  });

  it("conecta, e a consulta mostra a conta sem credencial alguma", async () => {
    const pessoa = await nova();

    const fim = await bancada.conectar(pessoa, AGENDA);

    expect(fim.resultado).toBe("conectado");
    const contas = await bancada.contas(pessoa);
    expect(contas.conexoes).toEqual([
      {
        id: fim.conexao,
        version: 1,
        servico: AGENDA,
        nome: "Agenda simulada",
        descricao: "Calendários e eventos",
        rotulo: "conta-1@exemplo.invalid",
        situacao: "conectado",
        motivo: null,
        acesso: "editar",
        permissoes: [
          { id: "ver", nome: "Ver eventos", concedida: true },
          { id: "mudar", nome: "Mudar eventos", concedida: true },
        ],
        conectadaEm: bancada.ambiente.relogio.agora(),
        atualizadaEm: null,
      },
    ]);
    expect(contas.servicos.map((s) => s.servico)).toEqual([AGENDA, TAREFAS]);
    expect(contas.conectando).toEqual([]);
    for (const credencial of bancada.agenda.emitidas) {
      expect(JSON.stringify(contas)).not.toContain(credencial);
    }
  });

  it("conceder só parte ativa só o que foi concedido", async () => {
    const pessoa = await nova();

    const fim = await bancada.conectar(pessoa, TAREFAS, { escopos: ["tarefas.ler"] });

    expect(fim.resultado).toBe("conectado_em_parte");
    const [conexao] = (await bancada.contas(pessoa)).conexoes;
    expect(conexao).toMatchObject({ situacao: "conectado_em_parte", acesso: "consultar" });
    expect(conexao?.permissoes).toEqual([
      { id: "ver", nome: "Ver tarefas", concedida: true },
      { id: "propor", nome: "Alterar com confirmação", concedida: false },
    ]);
    expect(
      await comoAdmin("SELECT permission FROM connection_permissions WHERE owner_id = $1", [
        pessoa.titular,
      ]),
    ).toEqual([{ permission: "ver" }]);
  });

  it("sem permissão alguma, guarda o acesso só até revogar", async () => {
    const pessoa = await nova();

    const fim = await bancada.conectar(pessoa, TAREFAS, { escopos: [] });

    expect(fim).toEqual({ resultado: "sem_permissoes", conexao: null });
    expect(await conexoesDe(pessoa)).toEqual([]);
    const acesso = bancada.tarefas.emitidas.at(-2) as string;
    const guardadas = () =>
      comoAdmin(
        `SELECT s.id FROM connection_private.connection_secrets s
         JOIN connection_revocations r USING (owner_id, id) WHERE s.owner_id = $1`,
        [pessoa.titular],
      );
    expect(await guardadas()).toHaveLength(1);
    await bancada.executor.executar();
    expect(await guardadas()).toEqual([]);
    expect(bancada.tarefas.aceita(acesso)).toBe(false);
  });

  it("recusar na tela do provedor volta só com o código nosso", async () => {
    const pessoa = await nova();
    const endereco = await bancada.abrir(pessoa, AGENDA);

    const fim = await bancada.concluir(pessoa, AGENDA, bancada.agenda.decidir(endereco, "recusar"));

    expect(fim).toEqual({ resultado: "recusado", conexao: null });
    expect((await bancada.contas(pessoa)).conectando).toEqual([]);
    expect(JSON.stringify(bancada.registros)).not.toContain("denied the request");
  });

  it("conta barrada pela administração da empresa volta com o resultado próprio", async () => {
    const pessoa = await nova();
    const volta = new URL(bancada.agenda.decidir(await bancada.abrir(pessoa, AGENDA), "recusar"));
    volta.searchParams.set("error", "admin_policy_enforced");

    const fim = await bancada.concluir(pessoa, AGENDA, volta.toString());

    expect(fim).toEqual({ resultado: "conta_barrada", conexao: null });
    expect((await bancada.contas(pessoa)).conectando).toEqual([]);
  });

  it("aberto e sem resposta, aparece como conectando até vencer", async () => {
    const pessoa = await nova();
    await bancada.abrir(pessoa, AGENDA);

    expect((await bancada.contas(pessoa)).conectando).toEqual([
      { servico: AGENDA, nome: "Agenda simulada", descricao: "Calendários e eventos" },
    ]);

    bancada.ambiente.relogio.avancar(10 * 60_000);
    expect((await bancada.contas(pessoa)).conectando).toEqual([]);
  });
});

describe("o estado vale uma vez, por 10 minutos, para a pessoa e a sessão", () => {
  const recusado = { resultado: "pedido_invalido", conexao: null };

  it("não vale a segunda vez", async () => {
    const pessoa = await nova();
    const volta = bancada.agenda.decidir(await bancada.abrir(pessoa, AGENDA), { conta: conta() });
    expect((await bancada.concluir(pessoa, AGENDA, volta)).resultado).toBe("conectado");

    expect(await bancada.concluir(pessoa, AGENDA, volta)).toEqual(recusado);
  });

  it("não vale depois de 10 minutos, e o provedor nem é chamado", async () => {
    const pessoa = await nova();
    const volta = bancada.agenda.decidir(await bancada.abrir(pessoa, AGENDA), { conta: conta() });
    const antes = bancada.agenda.chamadas.trocar;
    bancada.ambiente.relogio.avancar(10 * 60_000);

    expect(await bancada.concluir(pessoa, AGENDA, volta)).toEqual(recusado);
    expect(bancada.agenda.chamadas.trocar).toBe(antes);
  });

  it("não vale com outra conta aberta, nem em outra sessão, nem em outro serviço", async () => {
    const pessoa = await nova();
    const outra = await bancada.pessoa();
    const volta = bancada.agenda.decidir(await bancada.abrir(pessoa, AGENDA), { conta: conta() });
    const antes = bancada.agenda.chamadas.trocar;

    expect(await bancada.concluir(outra, AGENDA, volta)).toEqual(recusado);
    expect(await bancada.concluir(await pessoa.entrarDeNovo(), AGENDA, volta)).toEqual(recusado);
    expect(await bancada.concluir(pessoa, TAREFAS, volta)).toEqual(recusado);
    expect(bancada.agenda.chamadas.trocar).toBe(antes);
    expect(await conexoesDe(outra)).toEqual([]);

    // As tentativas alheias não gastaram o pedido.
    expect((await bancada.concluir(pessoa, AGENDA, volta)).resultado).toBe("conectado");
  });

  it("a rota de retorno não consome o estado de outra conta", async () => {
    const pessoa = await nova();
    const outra = await bancada.pessoa();
    const volta = bancada.agenda.decidir(await bancada.abrir(outra, AGENDA), { conta: conta() });
    const naoExiste = new URL(volta);
    naoExiste.searchParams.set("state", "z".repeat(43));
    const pedidos = () =>
      comoAdmin("SELECT * FROM connection_requests WHERE owner_id = $1 ORDER BY id", [
        outra.titular,
      ]);
    const antes = await pedidos();
    expect(antes.length).toBeGreaterThan(0);
    vi.doMock("../../servidor/montagem.ts", async (original) => ({
      ...(await original<typeof import("../../servidor/montagem.ts")>()),
      montagem: () => ({ rotasDeConexao: bancada.rotas }),
    }));
    try {
      const { GET } = await import("../../app/api/conexoes/[servico]/retorno/route.ts");
      const pedir = (url: string) =>
        GET(new Request(url, { headers: { cookie: pessoa.cookie } }), {
          params: Promise.resolve({ servico: AGENDA }),
        });
      const alheio = await pedir(volta);
      const ausente = await pedir(naoExiste.href);
      expect(alheio.status).toBe(ausente.status);
      expect(alheio.headers.get("location")).toBe(ausente.headers.get("location"));
      expect(await alheio.text()).toBe(await ausente.text());
      expect(await pedidos()).toEqual(antes);
      expect((await bancada.concluir(outra, AGENDA, volta)).resultado).toBe("conectado");
    } finally {
      vi.doUnmock("../../servidor/montagem.ts");
    }
  });

  it("estado inventado ou ausente não vale", async () => {
    const pessoa = await nova();
    for (const volta of ["http://x.invalid/?code=a&state=inventado", "http://x.invalid/?code=a"]) {
      expect(await bancada.concluir(pessoa, AGENDA, volta)).toEqual(recusado);
    }
  });
});

describe("uma identidade, uma conexão", () => {
  it("duas autorizações ao mesmo tempo não criam duas conexões", async () => {
    for (let rodada = 0; rodada < 5; rodada += 1) {
      const pessoa = await nova();
      // Dois navegadores, cada um com o próprio pedido aberto, voltando juntos.
      const outraAba = await pessoa.entrarDeNovo();
      const primeira = bancada.agenda.decidir(await bancada.abrir(pessoa, AGENDA), {
        conta: conta(),
      });
      const segunda = bancada.agenda.decidir(await bancada.abrir(outraAba, AGENDA), {
        conta: conta(),
      });

      const fins = await Promise.all([
        bancada.concluir(pessoa, AGENDA, primeira),
        bancada.concluir(outraAba, AGENDA, segunda),
      ]);

      expect(fins.map((fim) => fim.resultado)).toEqual(["conectado", "conectado"]);
      expect(fins[0]?.conexao).toBe(fins[1]?.conexao);
      expect(await conexoesDe(pessoa)).toHaveLength(1);
    }
  });

  it("o banco recusa a segunda linha da mesma identidade", async () => {
    const pessoa = await nova();
    await bancada.conectar(pessoa, AGENDA);

    await expect(
      comoAdmin(
        `INSERT INTO connections (owner_id, id, service, external_id, label, connected_at,
           changed_at, changed_channel)
         SELECT owner_id, $2, service, external_id, label, connected_at, changed_at, changed_channel
         FROM connections WHERE owner_id = $1`,
        [pessoa.titular, bancada.ambiente.novoId()],
      ),
    ).rejects.toMatchObject({ constraint: "connections_identity" });
  });

  it("identidades diferentes e serviços diferentes são conexões separadas", async () => {
    const pessoa = await nova();
    await bancada.conectar(pessoa, AGENDA, { conta: "conta-1" });
    await bancada.conectar(pessoa, AGENDA, { conta: "conta-2" });
    await bancada.conectar(pessoa, TAREFAS, { conta: "conta-1" });

    expect((await conexoesDe(pessoa)).map((c) => c.service)).toEqual([AGENDA, AGENDA, TAREFAS]);
  });
});

describe("reconexão", () => {
  it("com a mesma identidade, a conexão é a mesma, em uma geração nova", async () => {
    const pessoa = await nova();
    const { conexao } = await bancada.conectar(pessoa, AGENDA);

    const fim = await bancada.conectar(pessoa, AGENDA, { reconectar: conexao as Id });

    expect(fim).toEqual({ resultado: "conectado", conexao });
    expect(await conexoesDe(pessoa)).toMatchObject([{ generation: 2, status: "active" }]);
  });

  it("com outra identidade, revoga a concessão e preserva a conexão certa", async () => {
    const pessoa = await nova();
    const { conexao } = await bancada.conectar(pessoa, AGENDA);
    const acessoOriginal = bancada.agenda.emitidas.at(-2) as string;

    const fim = await bancada.conectar(pessoa, AGENDA, {
      conta: "conta-2",
      reconectar: conexao as Id,
    });

    expect(fim).toEqual({ resultado: "outra_identidade", conexao });
    expect(await conexoesDe(pessoa)).toMatchObject([{ generation: 1 }]);
    const acessoRecusado = bancada.agenda.emitidas.at(-2) as string;
    await bancada.executor.executar();
    expect(bancada.agenda.aceita(acessoRecusado)).toBe(false);
    expect(bancada.agenda.aceita(acessoOriginal)).toBe(true);
    expect(
      await comoAdmin("SELECT id FROM connection_private.connection_secrets WHERE owner_id = $1", [
        pessoa.titular,
      ]),
    ).toEqual([{ id: conexao }]);
  });

  it("concedendo menos, o que saiu é apagado daqui", async () => {
    const pessoa = await nova();
    const { conexao } = await bancada.conectar(pessoa, AGENDA);
    bancada.apagamentos.length = 0;

    await bancada.conectar(pessoa, AGENDA, {
      reconectar: conexao as Id,
      escopos: ["eventos.ler"],
    });

    expect(bancada.apagamentos).toEqual([
      { titular: pessoa.titular, conexao, permissoes: ["mudar"] },
    ]);
  });

  it("não se reconecta a conta de outra pessoa nem a de outro serviço", async () => {
    const pessoa = await nova();
    const outra = await bancada.pessoa();
    const { conexao } = await bancada.conectar(pessoa, AGENDA);

    for (const [quem, servico] of [
      [outra, AGENDA],
      [pessoa, TAREFAS],
    ] as const) {
      expect((await bancada.iniciarNaApi(quem, servico, conexao as Id)).status).toBe(404);
    }
  });
});

describe("falha do provedor na troca", () => {
  it.each(["falha", "resposta_perdida", "fora_do_contrato"] as const)(
    "%s não grava nada, e o texto dele não passa adiante",
    async (comportamento) => {
      const pessoa = await nova();
      bancada.agenda.programar("trocar", comportamento);
      const endereco = await bancada.abrir(pessoa, AGENDA);
      const volta = bancada.agenda.decidir(endereco, { conta: conta() });

      const fim = await bancada.concluir(pessoa, AGENDA, volta);

      expect(fim).toEqual({ resultado: "indisponivel", conexao: null });
      expect(await conexoesDe(pessoa)).toEqual([]);
      const codigo = new URL(volta).searchParams.get("code") as string;
      expect(JSON.stringify(bancada.registros)).not.toContain(codigo);
      expect(JSON.stringify(bancada.registros)).not.toContain("invalid_request");
    },
  );
});
