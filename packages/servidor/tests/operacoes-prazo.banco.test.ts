/**
 * O prazo de uma chamada é o do momento em que ela saiu: reiniciar o serviço com outro limite, ou
 * trocar a versão do conector, não muda o que já foi gravado na linha.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { criarApi } from "../api.ts";
import { criarOperacoes } from "../operacoes.ts";
import { criarExecutor } from "../trabalhos.ts";
import { abrirOperacoes, type Cena, confirmada, detalhe } from "./operacoes-apoio.ts";

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const ENVIADA = "2026-03-16T14:00:00.000Z";
/** Prazo de início, os 30 s de chamada do serviço que envia e o prazo do conector. */
const SOMA = 10_000 + 30_000 + 3 * HORA;
const FIM = Date.parse(ENVIADA) + SOMA;

let cena: Cena;
let a: Pessoa;
beforeAll(async () => {
  cena = await abrirOperacoes();
});
beforeEach(async () => {
  await cena.ambiente.comoAdmin("DELETE FROM jobs; DELETE FROM external_operations");
  a = await cena.ambiente.pessoa();
  cena.novoSimulador({ gravaAteMs: 3 * HORA });
});
afterAll(async () => {
  await cena?.ambiente.fechar();
});

const irAte = (instante: number) =>
  cena.ambiente.relogio.avancar(instante - Date.parse(cena.ambiente.relogio.agora()));

const gravado = async (id: string) =>
  (
    await cena.ambiente.comoAdmin<{ fim: string | null }>(
      `SELECT CASE WHEN effect_until = 'infinity' THEN 'sem limite'
              ELSE to_char(effect_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END
              AS fim
       FROM external_operations WHERE id = $1`,
      [id],
    )
  )[0]?.fim;

/** O mesmo banco e a mesma fila, atendidos por um serviço que subiu com outro tempo de chamada. */
function reiniciado(prazoDaChamadaMs: number) {
  const { ambiente } = cena;
  const operacoes = criarOperacoes({
    banco: ambiente.banco,
    conectores: [cena.simulador],
    chave: "chave-de-teste",
    ids: { novo: () => ambiente.novoId() },
    relogio: async () => ambiente.relogio.agora(),
    prazoDaChamadaMs,
  });
  const fontes = { ...ambiente.fontes, modulos: [operacoes.modulo] };
  const api = criarApi(fontes);
  return {
    executar: () => criarExecutor(fontes).executar(),
    async repropor(id: string) {
      const { version, status } = await detalhe(a, id);
      const resposta = await api.tratar(
        new Request(`${ORIGEM}/api/v1/comandos`, {
          method: "POST",
          headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
          body: JSON.stringify(
            a.envelope("reproporOperacao", {
              entity_id: id,
              observed_version: version,
              changes: { status: { seen: status, next: "proposed" } },
            }),
          ),
        }),
      );
      return ((await resposta.json()) as { receipt: Record<string, unknown> }).receipt;
    },
    async detalhe(id: string) {
      const resposta = await api.tratar(
        new Request(`${ORIGEM}/api/v1/consultas/detalheDaOperacao?id=${id}`, {
          headers: a.cabecalhos,
        }),
      );
      return ((await resposta.json()) as { data: Record<string, unknown> }).data;
    },
  };
}

/** Enviada às 14:00, sem resposta. */
async function semResposta() {
  irAte(Date.parse(ENVIADA));
  const id = await confirmada(cena, a);
  await cena.executar();
  return id;
}

/** Cinco consultas sem resposta: a conferir à mão com a chamada ainda por gravar. */
async function aConferirCedo() {
  cena.simulador.programar("grava_tarde");
  cena.simulador.programarConferencia("falha", "falha", "falha", "falha", "falha");
  const id = await semResposta();
  for (const minutos of [1, 5, 15, 60]) {
    cena.ambiente.relogio.avancar(minutos * MINUTO);
    await cena.executar();
  }
  expect((await detalhe(a, id)).status).toBe("manual_review");
  return id;
}

describe("o que a linha guarda", () => {
  it("até quando a chamada pode ter efeito, com os prazos do envio", async () => {
    cena.simulador.programar("grava_tarde");
    const id = await semResposta();

    expect(await gravado(id)).toBe(new Date(FIM).toISOString());
  });

  it("sem prazo declarado, diz que não há limite, e não que não se sabe", async () => {
    cena.novoSimulador({ gravaAteMs: null });
    cena.simulador.programar("grava_tarde");
    const id = await semResposta();

    expect(await gravado(id)).toBe("sem limite");
  });

  it("antes de sair, e de volta a proposta, não há o que dizer", async () => {
    const id = await confirmada(cena, a);
    expect(await gravado(id)).toBeNull();
    cena.simulador.programar("versao_mudou");
    await cena.executar();

    expect((await detalhe(a, id)).status).toBe("proposed");
    expect(await gravado(id)).toBeNull();
  });

  it("o banco não aceita 'em andamento' com a chamada sem o fim dela", async () => {
    const id = await confirmada(cena, a);

    await expect(
      cena.ambiente.comoAdmin(
        "UPDATE external_operations SET status = 'executing', called_at = $2 WHERE id = $1",
        [id, ENVIADA],
      ),
    ).rejects.toThrow("external_operations_effect");
  });
});

describe("serviço que reinicia com outro tempo de chamada", () => {
  it("menor: a reproposta continua esperando o prazo do envio", async () => {
    const id = await aConferirCedo();
    const novo = reiniciado(1_000);
    irAte(FIM - 5_000);

    expect(await novo.repropor(id)).toMatchObject({
      result: "rejected",
      code: "ainda_pode_concluir",
      message: expect.stringContaining("a partir das 14:01."),
    });
    expect((await novo.detalhe(id)).repropose_from).toBe(new Date(FIM + 1).toISOString());
    irAte(FIM + 1);
    expect((await novo.repropor(id)).result).toBe("applied");
  });

  it("maior: não estica o que foi gravado", async () => {
    const id = await aConferirCedo();
    const novo = reiniciado(4 * MINUTO);
    irAte(FIM + 1);

    expect((await novo.detalhe(id)).can_repropose).toBe(true);
    expect((await novo.repropor(id)).result).toBe("applied");
  });

  it("menor: 'nada mudou' também espera o prazo do envio", async () => {
    cena.simulador.programar("grava_tarde");
    const id = await semResposta();
    const novo = reiniciado(1_000);

    irAte(FIM - 5_000);
    await novo.executar();

    expect((await detalhe(a, id)).status).toBe("uncertain");
  });
});

describe("conector que muda de prazo entre a chamada e a conferência", () => {
  it("passa a declarar um: o que saiu sem limite continua sem limite", async () => {
    cena.novoSimulador({ gravaAteMs: null });
    cena.simulador.programar("nao_grava_sem_responder");
    const id = await semResposta();

    cena.simulador.gravaAteMs = 0;
    for (const minutos of [1, 5, 15, 60]) {
      cena.ambiente.relogio.avancar(minutos * MINUTO);
      await cena.executar();
    }

    expect(await detalhe(a, id)).toMatchObject({
      status: "manual_review",
      can_repropose: false,
      repropose_from: null,
    });
  });

  it("encurta: 'nada mudou' não vale antes do fim gravado", async () => {
    cena.simulador.programar("grava_tarde");
    const id = await semResposta();

    cena.simulador.gravaAteMs = 0;
    cena.ambiente.relogio.avancar(5 * MINUTO);
    await cena.executar();

    expect((await detalhe(a, id)).status).toBe("uncertain");
  });

  it("alonga: o que saiu com prazo curto prova no prazo curto", async () => {
    cena.novoSimulador({ gravaAteMs: 0 });
    cena.simulador.programar("nao_grava_sem_responder");
    const id = await semResposta();

    cena.simulador.gravaAteMs = 3 * HORA;
    cena.ambiente.relogio.avancar(MINUTO);
    await cena.executar();

    expect((await detalhe(a, id)).status).toBe("proposed");
  });
});
