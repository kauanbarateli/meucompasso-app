/** Regressões de autorização, custo, revisão e retomada do resumo. */
import { fuso } from "@app/base/tempo";
import { criarIaSimulada } from "@app/conectores/simulador-ia";
import { criarReunioesNoServidor } from "@app/reunioes/servidor";
import { criarApi } from "@app/servidor/api";
import type { LeitorDeConta } from "@app/servidor/modulo";
import { criarExecutor } from "@app/servidor/trabalhos";
import { abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import exemplo from "../../../contracts/timbro/v1/transcricao.exemplo.json" with { type: "json" };
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { criarResumoComIa } from "../servidor/resumo-ia.ts";

let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
});
afterAll(() => ambiente?.fechar());

async function cenario() {
  const pessoa = await ambiente.pessoa();
  const documento = ambiente.novoId();
  const texto = JSON.stringify(exemplo);
  await ambiente.comoAdmin(
    "INSERT INTO drive_entries (owner_id,id,name,modified_at,channel) VALUES ($1,$2,'Reunião sintética',now(),'timbro')",
    [pessoa.titular, documento],
  );
  await ambiente.comoAdmin(
    "INSERT INTO drive_transcripts (owner_id,id,content,stored_size) VALUES ($1,$2,$3::jsonb,$4)",
    [pessoa.titular, documento, texto, Buffer.byteLength(texto)],
  );
  const simulador = criarIaSimulada();
  // A IA lê a conta depois de a fila conferir os módulos e antes de despachar: é a janela da prova.
  let naJanela: (() => Promise<unknown>) | null = null;
  let depoisDaLeitura: (() => Promise<unknown>) | null = null;
  let faltamLeituras = 0;
  const conta: LeitorDeConta = {
    async ler(banco, titular) {
      const agora = naJanela;
      naJanela = null;
      await agora?.();
      if (faltamLeituras > 0 && --faltamLeituras === 0) {
        const depois = depoisDaLeitura;
        depoisDaLeitura = null;
        await depois?.();
      }
      return CONTA.ler(banco, titular);
    },
  };
  const ia = criarResumoComIa({
    banco: ambiente.banco,
    conta,
    aceitesExigidos: {},
    relogio: ambiente.relogio,
    ids: ambiente.fontes.ids,
    configuracao: {
      fornecedor: "Simulador",
      retencao: "Nenhuma",
      politica: "sonda-1",
      tetoEmCentavos: 10,
      provedor: simulador,
    },
  });
  const reunioes = criarReunioesNoServidor(ia.prever);
  const fontes = { ...ambiente.fontes, modulos: [CONTA, reunioes, ia.modulo] };
  const api = criarApi(fontes);
  const executor = criarExecutor(fontes);
  const comando = async (nome: string, dados: Record<string, unknown>) => {
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(pessoa.envelope(nome, dados)),
      }),
    );
    return (await resposta.json()).receipt;
  };
  const consultar = async () => {
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/resumoDaReuniao?id=${documento}`, {
        headers: pessoa.cabecalhos,
      }),
    );
    return (await resposta.json()).data;
  };
  const gerar = async (replace = false) => {
    const estado = await consultar();
    return comando("gerarResumoDaReuniao", {
      entity_id: documento,
      changes: {
        revision: { next: estado.revision },
        summary_version: { next: estado.version },
        estimated_cents: { next: 1 },
        ...(replace && { replace: { next: true } }),
      },
    });
  };
  const autorizada = await comando("autorizarFonteDaIa", {
    changes: { source: { next: { module: "arquivos" } }, policy: { next: "sonda-1" } },
  });
  expect(autorizada.result).toBe("applied");
  const desativar = (modulo: string) =>
    ambiente.comoAdmin(
      `INSERT INTO module_settings (owner_id,id,module,disabled,created_at,changed_at,changed_channel)
       VALUES ($1,$2,$3,true,now(),now(),'web')`,
      [pessoa.titular, ambiente.novoId(), modulo],
    );
  return {
    pessoa,
    documento,
    simulador,
    reunioes,
    assistente: ia.modulo,
    executor,
    consultar,
    gerar,
    desativar,
    naJanela: (fazer: () => Promise<unknown>) => {
      naJanela = fazer;
    },
    depoisDaLeitura: (fazer: () => Promise<unknown>) => {
      depoisDaLeitura = fazer;
      faltamLeituras = 2;
    },
  };
}

const derivados = (titular: string) =>
  ambiente.comoAdmin("SELECT id, content FROM meeting_derivatives WHERE owner_id = $1", [titular]);

it("B não lê, não altera, não apaga e não insere derivado nem estado de A", async () => {
  const c = await cenario();
  await c.gerar();
  await c.executor.executar();
  const b = await ambiente.pessoa();
  for (const tabela of ["meeting_derivatives", "meeting_summary_state"]) {
    const deA = () =>
      ambiente.comoAdmin(`SELECT * FROM ${tabela} WHERE owner_id = $1`, [c.pessoa.titular]);
    const antes = await deA();
    expect(antes, tabela).toHaveLength(1);
    await ambiente.banco.comoPessoa(b.titular, async (banco) => {
      expect((await sql`SELECT 1 FROM ${sql.id(tabela)}`.execute(banco)).rows).toEqual([]);
      await sql`UPDATE ${sql.id(tabela)} SET version = version + 1`.execute(banco);
      await sql`DELETE FROM ${sql.id(tabela)}`.execute(banco);
    });
    expect(await deA(), tabela).toEqual(antes);
  }
  await expect(
    ambiente.banco.comoPessoa(b.titular, (banco) =>
      sql`INSERT INTO meeting_summary_state (owner_id,id,source_revision,status,changed_at)
        VALUES (${c.pessoa.titular}, ${ambiente.novoId()}, 1, 'vazio', now())`.execute(banco),
    ),
  ).rejects.toMatchObject({ code: "42501" });
});

it("não há transação aberta enquanto a IA responde", async () => {
  const c = await cenario();
  const iniciada = Promise.withResolvers<void>();
  const liberar = Promise.withResolvers<void>();
  c.simulador.programar({ tipo: "esperar", iniciada: iniciada.resolve, ate: liberar.promise });
  await c.gerar();
  const execucao = c.executor.executar();
  try {
    await iniciada.promise;
    await expect
      .poll(async () => {
        const [linha] = await ambiente.comoAdmin<{ n: number }>(
          `SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE datname = current_database() AND state LIKE 'idle in transaction%'`,
        );
        return linha?.n;
      })
      .toBe(0);
  } finally {
    liberar.resolve();
    await execucao;
  }
  expect((await c.consultar()).status).toBe("pronto");
});

it.each(["assistente", "reunioes"])(
  "desativar %s antes do despacho impede o envio do texto",
  async (modulo) => {
    const c = await cenario();
    expect((await c.gerar()).result).toBe("applied");
    c.naJanela(() => c.desativar(modulo));
    await c.executor.executar();
    expect(c.simulador.chamadas).toHaveLength(0);
  },
);

it("gerar de novo que falha não apaga o resumo que já estava pronto", async () => {
  const c = await cenario();
  await c.gerar();
  await c.executor.executar();
  const antes = await derivados(c.pessoa.titular);
  expect(antes).toHaveLength(1);
  c.simulador.programar({ tipo: "malformada" });
  expect((await c.gerar(true)).result).toBe("applied");
  await c.executor.executar();
  expect(await derivados(c.pessoa.titular)).toEqual(antes);
});

it.each(["assistente", "reunioes"])(
  "reativar %s não depende de trabalho cancelado que já venceu",
  async (modulo) => {
    const c = await cenario();
    await c.gerar();
    await c.desativar(modulo);
    await c.executor.executar();
    // O mesmo efeito da limpeza, que apaga o trabalho cancelado depois do prazo.
    await ambiente.comoAdmin("DELETE FROM jobs WHERE owner_id = $1 AND status = 'canceled'", [
      c.pessoa.titular,
    ]);
    await ambiente.comoAdmin("UPDATE module_settings SET disabled = false WHERE owner_id = $1", [
      c.pessoa.titular,
    ]);
    await ambiente.banco.comoPessoa(c.pessoa.titular, (banco) =>
      (modulo === "assistente" ? c.assistente : c.reunioes).desativacao.retomar({
        banco,
        titular: c.pessoa.titular,
        fuso: fuso("UTC"),
        agora: ambiente.relogio.agora(),
      }),
    );
    await c.executor.executar();
    expect((await c.consultar()).status).not.toBe("gerando");
    expect((await c.gerar()).code).not.toBe("resumo_existente");
    // O executor atende a fila de todas as contas; conclua a nova tentativa deste cenário.
    await c.executor.executar();
  },
);

it("revisão recebida com o pedido na fila não envia nem cobra pelo pedido antigo", async () => {
  const c = await cenario();
  expect((await c.gerar()).result).toBe("applied");
  await ambiente.comoAdmin(
    "UPDATE drive_transcripts SET content=jsonb_set(content, '{revision}', '2'::jsonb) WHERE owner_id=$1 AND id=$2",
    [c.pessoa.titular, c.documento],
  );
  await c.executor.executar();
  expect(c.simulador.chamadas).toHaveLength(0);
  expect(
    await ambiente.comoAdmin("SELECT 1 FROM ai_usage WHERE owner_id=$1", [c.pessoa.titular]),
  ).toEqual([]);
  expect((await c.consultar()).points).toEqual([]);
});

it("a leitura de estado não lê a transcrição para prever custo", async () => {
  const c = await cenario();
  expect((await c.gerar()).result).toBe("applied");
  await c.executor.executar();
  let previsoes = 0;
  const reservar = c.simulador.reservar;
  c.simulador.reservar = (trechos) => {
    previsoes++;
    return reservar(trechos);
  };
  const estado = await c.consultar();
  expect(estado).toMatchObject({ status: "pronto", estimated_cents: null });
  expect(previsoes).toBe(0);
});

it.each(["assistente", "reunioes"])(
  "desativar %s após ler a fonte cancela a reserva antes do envio",
  async (modulo) => {
    const c = await cenario();
    expect((await c.gerar()).result).toBe("applied");
    c.depoisDaLeitura(() => c.desativar(modulo));
    await c.executor.executar();
    expect(c.simulador.chamadas).toEqual([]);
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM ai_usage WHERE owner_id=$1", [c.pessoa.titular]),
    ).toEqual([]);
  },
);

it("uma revisão depois da leitura da fonte não é enviada nem cobrada", async () => {
  const c = await cenario();
  expect((await c.gerar()).result).toBe("applied");
  c.depoisDaLeitura(() =>
    ambiente.comoAdmin(
      "UPDATE drive_transcripts SET version=2, content=jsonb_set(content, '{revision}', '2'::jsonb) WHERE owner_id=$1 AND id=$2",
      [c.pessoa.titular, c.documento],
    ),
  );
  await c.executor.executar();
  expect(c.simulador.chamadas).toEqual([]);
  expect(
    await ambiente.comoAdmin("SELECT 1 FROM ai_usage WHERE owner_id=$1", [c.pessoa.titular]),
  ).toEqual([]);
});

it("alteração da fala após a leitura não envia conteúdo antigo mesmo sem alterar a revisão", async () => {
  const c = await cenario();
  await c.gerar();
  c.depoisDaLeitura(() =>
    ambiente.comoAdmin(
      "UPDATE drive_transcripts SET content=jsonb_set(content, '{utterances,0,text}', to_jsonb('Outra fala sintética'::text)) WHERE owner_id=$1 AND id=$2",
      [c.pessoa.titular, c.documento],
    ),
  );
  await c.executor.executar();
  expect(c.simulador.chamadas).toEqual([]);
  expect(
    await ambiente.comoAdmin("SELECT 1 FROM ai_usage WHERE owner_id=$1", [c.pessoa.titular]),
  ).toEqual([]);
});
