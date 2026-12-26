import { aceitar } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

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
async function montagemCom(papel: string) {
  const { host, port, database } = ambiente.configuracao(papel);
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${papel}@${host}:${port}/${database}`);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  // Nas suítes, a sessão e o recibo usam o mesmo segredo sintético.
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  const registros: { codigo: string; falha?: { tipo: string } }[] = [];
  vi.spyOn(console, "log").mockImplementation((linha) => registros.push(JSON.parse(linha)));
  vi.resetModules();
  const { api } = await import("../servidor/montagem.ts");
  const chamar = (caminho: string, init: RequestInit = {}) =>
    api().tratar(
      new Request(`${ORIGEM}${caminho}`, {
        ...init,
        headers: { ...a.cabecalhos, ...init.headers },
      }),
    );
  return { chamar, registros };
}

const LISTA = "/api/v1/consultas/listaDeTarefas";

describe("montagem do serviço", () => {
  it("atende com o papel do serviço", async () => {
    const { chamar } = await montagemCom("app_service");

    expect((await chamar(LISTA)).status).toBe(200);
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
