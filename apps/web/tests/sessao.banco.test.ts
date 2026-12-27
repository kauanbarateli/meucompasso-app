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
import { entrar } from "../servidor/entrada.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { consultarNaPagina } from "../servidor/pagina.ts";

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
