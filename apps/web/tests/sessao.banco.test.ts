/**
 * A sessão dura 30 dias sem uso, e abrir a página é uso. Aqui o navegador é de quem só abre,
 * sem clicar em nada: guarda o cookie pelo prazo que veio nele e não faz pedido nenhum além
 * da própria página.
 */
import { aceitar } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { proxy } from "../proxy.ts";
import { aceitarPelaRota, sairPelaRota } from "../servidor/aceite.ts";
import { apiDeArquivos } from "../servidor/arquivos.ts";
import { criarContaPelaRota } from "../servidor/cadastro.ts";
import { entrar } from "../servidor/entrada.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";
import { consultarNaPagina } from "../servidor/pagina.ts";
import { trocar } from "../servidor/rotas-de-senha.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterAll(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

const DIA = 24 * 60 * 60 * 1000;

function navegador() {
  const guardados = new Map<string, { valor: string; ate: number }>();
  return {
    guardar(cookies: string[]) {
      for (const cookie of cookies) {
        const [par = "", ...atributos] = cookie.split("; ");
        const [nome = "", valor = ""] = par.split("=");
        const prazo = atributos.find((atributo) => atributo.startsWith("Max-Age="));
        guardados.set(nome, { valor, ate: Date.now() + Number(prazo?.slice(8) ?? 0) * 1000 });
      }
    },
    cookie() {
      return [...guardados]
        .filter(([, { ate }]) => ate > Date.now())
        .map(([nome, { valor }]) => `${nome}=${valor}`)
        .join("; ");
    },
  };
}

async function entrando(reiniciarRelogio = true) {
  if (reiniciarRelogio) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-16T14:00:00Z"));
  }
  const email = `${crypto.randomUUID()}@exemplo.invalid`;
  const senha = "senha-sintetica-local";
  const titular = await ambiente.identidade.criarAcesso({ nome: "Sintética", email, senha });
  await ambiente.banco.comoPessoa(titular, (transacao) =>
    CONTA.criar(transacao, { titular, fuso: "UTC" as never }, new Date().toISOString() as never),
  );
  // Sem o aceite, a pintura levaria à tela dele (LG-03).
  await aceitar(ambiente.banco, titular, textosAtuais());
  const aba = navegador();
  const resposta = await entrar(
    new Request(`${ORIGEM}/api/entrar`, {
      method: "POST",
      headers: { origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ email, senha }),
    }),
  );
  const cookies = resposta.headers.getSetCookie();
  aba.guardar(cookies);
  return { ...aba, cookies, titular };
}

/** Abrir a página: o que responde antes da pintura, e a pintura. */
async function abrirPagina(aba: ReturnType<typeof navegador>) {
  const cookie = aba.cookie();
  const antes = await proxy(
    new Request(`${ORIGEM}/`, { headers: cookie ? { cookie } : ({} as Record<string, string>) }),
  );
  aba.guardar(antes.headers.getSetCookie());
  return consultarNaPagina("tarefasDeHoje", cookie || null);
}

const depoisDe = (dias: number) => vi.setSystemTime(Date.now() + dias * DIA);

describe("sessão de quem só abre a página", () => {
  it("quem abre todo dia continua dentro no 31º dia e depois dele", async () => {
    const aba = await entrando();

    for (let dia = 1; dia <= 45; dia += 1) {
      depoisDe(1.001);
      expect([dia, (await abrirPagina(aba)).situacao]).toEqual([dia, "pronta"]);
    }
  });

  it("sair revoga o cookie anterior no próximo pedido e preserva a outra sessão", async () => {
    const a = await entrando();
    const b = await entrando(false);
    const cookieAnterior = a.cookie();
    expect((await consultarNaPagina("tarefasDeHoje", cookieAnterior)).situacao).toBe("pronta");
    expect((await consultarNaPagina("tarefasDeHoje", b.cookie())).situacao).toBe("pronta");
    const corpo = new FormData();
    corpo.set("conta", a.titular);
    const saida = await sairPelaRota(
      new Request(`${ORIGEM}/api/sair`, {
        method: "POST",
        headers: { origin: ORIGEM, cookie: cookieAnterior },
        body: corpo,
      }),
    );
    expect(saida.status).toBe(303);
    expect((await consultarNaPagina("tarefasDeHoje", cookieAnterior)).situacao).toBe("sem_sessao");
    expect((await consultarNaPagina("tarefasDeHoje", b.cookie())).situacao).toBe("pronta");
  });

  it("a sessão que some no meio da renovação pede entrada, e não responde serviço fora", async () => {
    const aba = await entrando();
    depoisDe(2);
    const consultar = () =>
      montagem().api.tratar(
        new Request(`${ORIGEM}/api/v1/consultas/tarefasDeHoje`, {
          headers: { cookie: aba.cookie(), "x-app-account": aba.titular, origin: ORIGEM },
        }),
      );
    // O banco responde à renovação como responde a quem perdeu a linha para uma troca de senha
    // ou uma saída no mesmo instante: a leitura a viu, a gravação não a encontra mais.
    const naRenovacao = async (corpo: string) => {
      await ambiente.comoAdmin(
        `CREATE OR REPLACE FUNCTION identity.ensaio_renovacao() RETURNS trigger LANGUAGE plpgsql
         AS $$ BEGIN ${corpo}; END $$`,
      );
      await ambiente.comoAdmin(
        'CREATE OR REPLACE TRIGGER ensaio_renovacao BEFORE UPDATE ON identity."session" FOR EACH ROW EXECUTE FUNCTION identity.ensaio_renovacao()',
      );
    };
    try {
      await naRenovacao("RETURN NULL");
      const perdida = await consultar();
      expect([perdida.status, (await perdida.json()).error?.code]).toEqual([401, "sem_sessao"]);

      // Falha de verdade do banco continua sendo serviço fora: a pessoa não é posta para fora.
      await naRenovacao("RAISE EXCEPTION 'falha sintética'");
      expect((await consultar()).status).toBe(503);
    } finally {
      await ambiente.comoAdmin('DROP TRIGGER IF EXISTS ensaio_renovacao ON identity."session"');
      await ambiente.comoAdmin("DROP FUNCTION IF EXISTS identity.ensaio_renovacao()");
    }
  });

  it("a primeira pintura só lê a sessão. A abertura da página é que renova o prazo", async () => {
    const aba = await entrando();
    depoisDe(2);
    expect((await consultarNaPagina("tarefasDeHoje", aba.cookie())).situacao).toBe("pronta");
    depoisDe(29);
    expect((await consultarNaPagina("tarefasDeHoje", aba.cookie())).situacao).toBe("sem_sessao");
  });

  it("uma renovação de A entregue depois da entrada de B não volta a sessão para A", async () => {
    const aba = await entrando();
    depoisDe(2);
    const atrasada = await proxy(new Request(ORIGEM, { headers: { cookie: aba.cookie() } }));

    const b = await entrando(false);
    aba.guardar(b.cookies);
    const atual = aba.cookie();
    aba.guardar(atrasada.headers.getSetCookie());

    expect(aba.cookie() === atual).toBe(true);
    expect((await consultarNaPagina("tarefasDeHoje", aba.cookie())).situacao).toBe("pronta");
  });

  it("consulta, comando, recebimento, retorno de conexão, arquivo e aceite não emitem cookie ao renovar", async () => {
    const aba = await entrando();
    depoisDe(2);
    const identidade = montagem().identidade;
    const sessaoOriginal = identidade.sessaoDe.bind(identidade);
    const espia = vi.spyOn(identidade, "sessaoDe").mockImplementation(async (...argumentos) => {
      const sessao = await sessaoOriginal(...argumentos);
      return (
        sessao && { ...sessao, cabecalhos: new Headers({ "set-cookie": "armadilha=sintetica" }) }
      );
    });
    try {
      const headers = { cookie: aba.cookie(), "x-app-account": aba.titular, origin: ORIGEM };
      const envelhecer = () =>
        ambiente.comoAdmin('UPDATE identity."session" SET "updatedAt" = $1 WHERE "userId" = $2', [
          new Date(Date.now() - 2 * DIA),
          aba.titular,
        ]);
      const naoEmite = async (tratar: () => Promise<Response>, status: number) => {
        await envelhecer();
        const resposta = await tratar();
        expect(resposta.status).toBe(status);
        expect(resposta.headers.getSetCookie()).toEqual([]);
      };
      await naoEmite(
        () =>
          montagem().api.tratar(
            new Request(`${ORIGEM}/api/v1/consultas/tarefasDeHoje`, { headers }),
          ),
        200,
      );
      await naoEmite(
        () =>
          montagem().api.tratar(
            new Request(`${ORIGEM}/api/v1/comandos`, {
              method: "POST",
              headers: { ...headers, "content-type": "application/json" },
              body: JSON.stringify({
                contract: "sync/v1",
                command: "criarTarefa",
                operation_id: crypto.randomUUID(),
                entity_id: crypto.randomUUID(),
                observed_version: null,
                after: null,
                changes: {
                  title: { next: "Tarefa sintética" },
                  description: { next: "" },
                  due_on: { next: null },
                },
                created_at: new Date().toISOString(),
              }),
            }),
          ),
        200,
      );
      await naoEmite(
        () =>
          montagem().api.tratar(
            new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
              method: "POST",
              headers: { ...headers, "content-type": "application/json" },
              body: JSON.stringify({
                contract: "sync/v1",
                request_id: crypto.randomUUID(),
                cursor: null,
              }),
            }),
          ),
        200,
      );
      await naoEmite(
        () =>
          montagem().rotasDeConexao.retorno(
            new Request(`${ORIGEM}/api/conexoes/teste/retorno`, { headers }),
            "teste",
          ),
        303,
      );
      await naoEmite(
        () =>
          apiDeArquivos().tratar(
            new Request(`${ORIGEM}/api/v1/arquivos/${crypto.randomUUID()}`, { headers }),
          ),
        404,
      );
      const corpo = new FormData();
      corpo.set("conta", aba.titular);
      await naoEmite(
        () =>
          aceitarPelaRota(
            new Request(`${ORIGEM}/api/aceite`, { method: "POST", headers, body: corpo }),
          ),
        303,
      );
    } finally {
      espia.mockRestore();
    }
  });

  it("cadastro, entrada, troca de senha e saída ainda emitem cookie", async () => {
    vi.useRealTimers();
    const email = `${crypto.randomUUID()}@exemplo.invalid`;
    const senha = `original-${crypto.randomUUID()}`;
    const novaSenha = `nova-${crypto.randomUUID()}`;
    const json = (caminho: string, corpo: object, cabecalhos: Record<string, string> = {}) =>
      new Request(`${ORIGEM}${caminho}`, {
        method: "POST",
        headers: { origin: ORIGEM, "content-type": "application/json", ...cabecalhos },
        body: JSON.stringify(corpo),
      });
    const cookiesDeSessao = (resposta: Response) =>
      resposta.headers
        .getSetCookie()
        .filter((cookie) => /^(?:__Secure-)?better-auth\.session_token=/.test(cookie));
    const cadastro = await criarContaPelaRota(
      json("/api/conta", {
        nome: "Pessoa sintética",
        email,
        senha,
        fuso: "UTC",
        aceite: { privacidade: 1, termos: 1 },
      }),
    );
    expect(cadastro.status).toBe(200);
    expect(cookiesDeSessao(cadastro)).toHaveLength(1);
    const { data } = await cadastro.json();
    const login = await entrar(json("/api/entrar", { email, senha }));
    expect(login.status).toBe(200);
    expect(cookiesDeSessao(login)).toHaveLength(1);
    const cookie = cookiesDeSessao(login)[0]?.split(";")[0] ?? "";
    const mudanca = await trocar(
      json(
        "/api/trocar-senha",
        { senhaAtual: senha, senha: novaSenha },
        { cookie, "x-app-account": data.conta },
      ),
    );
    expect(mudanca.status).toBe(200);
    expect(cookiesDeSessao(mudanca)).toHaveLength(1);
    const corpo = new FormData();
    corpo.set("conta", data.conta);
    const novoCookie = cookiesDeSessao(mudanca)[0]?.split(";")[0] ?? "";
    const saida = await sairPelaRota(
      new Request(`${ORIGEM}/api/sair`, {
        method: "POST",
        headers: { origin: ORIGEM, cookie: novoCookie },
        body: corpo,
      }),
    );
    expect(saida.status).toBe(303);
    expect(cookiesDeSessao(saida)).toHaveLength(1);
  });

  it("uma página atrasada do Cofre da conta A não substitui a sessão da conta B", async () => {
    const aba = await entrando();
    vi.stubEnv("COFRE_CONTAS_DE_TESTE", aba.titular);
    try {
      depoisDe(2);
      const atrasada = await proxy(
        new Request(`${ORIGEM}/cofre`, { headers: { cookie: aba.cookie() } }),
      );
      expect(atrasada.headers.get("content-security-policy")).toContain("'wasm-unsafe-eval'");
      expect(atrasada.headers.getSetCookie()).toEqual([]);
      const b = await entrando(false);
      aba.guardar(b.cookies);
      const atual = aba.cookie();
      aba.guardar(atrasada.headers.getSetCookie());
      expect(aba.cookie()).toBe(atual);
      expect(await consultarNaPagina("tarefasDeHoje", aba.cookie())).toMatchObject({
        situacao: "pronta",
        conta: b.titular,
      });
    } finally {
      vi.stubEnv("COFRE_CONTAS_DE_TESTE", "");
    }
  });

  it("trinta dias sem abrir encerram a sessão", async () => {
    const aba = await entrando();
    depoisDe(30.001);

    expect((await abrirPagina(aba)).situacao).toBe("sem_sessao");
  });
});
