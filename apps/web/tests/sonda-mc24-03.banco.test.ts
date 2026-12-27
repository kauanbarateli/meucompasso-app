/**
 * Sonda da revisão do MC24-03, escrita em leitura sobre 1e062a9b e ainda não executada.
 * Copie para apps/web/tests/ e rode só ela:
 *   pnpm vitest run apps/web/tests/sonda-mc24-03.banco.test.ts
 * Os casos com [defeito] no nome devem ficar vermelhos no código revisado; os [guarda], verdes.
 */

import type { ConfiguracaoDaIa } from "@app/assistente/servidor";
import { fuso } from "@app/base/tempo";
import { criarIaSimulada } from "@app/conectores/simulador-ia";
import { prazoDito } from "@app/reunioes/dominio";
import { apagarDerivadosDaTranscricao, criarReunioesNoServidor } from "@app/reunioes/servidor";
import { criarApi } from "@app/servidor/api";
import { criarExecutor } from "@app/servidor/trabalhos";
import { abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import exemplo from "../../../contracts/timbro/v1/transcricao.exemplo.json" with { type: "json" };
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { criarResumoComIa } from "../servidor/resumo-ia.ts";

const ZONA = "America/Sao_Paulo";
const PROMESSA = "Envio a proposta amanhã às 16:30";

let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
});
afterAll(() => ambiente?.fechar());

interface Item {
  tarefa: string;
  version: number;
  situacao: string;
  titulo: string;
  prazo: string | null;
  hora: string | null;
  fala: string;
}

async function cenario(falas: readonly string[]) {
  const pessoa = await ambiente.pessoa({ fuso: ZONA });
  const documento = ambiente.novoId();
  const transcricao = structuredClone(exemplo);
  transcricao.startedAt = "2026-03-16T13:00:00Z";
  transcricao.utterances = transcricao.utterances
    .slice(0, falas.length)
    .map((fala, posicao) => ({ ...fala, text: falas[posicao] as string }));
  await ambiente.comoAdmin(
    "INSERT INTO drive_entries (owner_id,id,name,modified_at,channel) VALUES ($1,$2,'Reunião sintética',now(),'timbro')",
    [pessoa.titular, documento],
  );
  const texto = JSON.stringify(transcricao);
  await ambiente.comoAdmin(
    "INSERT INTO drive_transcripts (owner_id,id,content,stored_size) VALUES ($1,$2,$3::jsonb,$4)",
    [pessoa.titular, documento, texto, Buffer.byteLength(texto)],
  );
  const simulador = criarIaSimulada();
  // Resposta escolhida pelo caso, para o que o simulador não sabe dizer.
  const respostas: string[] = [];
  const provedor: ConfiguracaoDaIa["provedor"] = {
    reservar: (trechos) => simulador.reservar(trechos),
    async chamar(trechos, sinal, opcoes) {
      const veio = await simulador.chamar(trechos, sinal, opcoes);
      const escolhida = respostas.shift();
      return escolhida === undefined ? veio : { ...(veio as object), texto: escolhida };
    },
  };
  const ia = criarResumoComIa({
    banco: ambiente.banco,
    conta: CONTA,
    aceitesExigidos: {},
    relogio: ambiente.relogio,
    ids: ambiente.fontes.ids,
    configuracao: {
      fornecedor: "Simulador",
      retencao: "Nenhuma",
      politica: "teste-1",
      tetoEmCentavos: 10,
      provedor,
    },
  });
  const modulos = [
    ...MODULOS.filter(({ id }) => id !== "reunioes" && id !== "assistente"),
    criarReunioesNoServidor(ia.prever),
    ia.modulo,
  ];
  const fontes = { ...ambiente.fontes, modulos };
  const api = criarApi(fontes);
  const executor = criarExecutor(fontes);
  const enviar = async (operacao: ReturnType<Pessoa["envelope"]>) => {
    const r = await api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(operacao),
      }),
    );
    return (await r.json()).receipt as { result: string; code?: string };
  };
  const comando = (nome: string, dados: Record<string, unknown>) =>
    enviar(pessoa.envelope(nome, dados));
  const sugestoes = async () => {
    const r = await api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/sugestoesDaReuniao?id=${documento}&estimate=1`, {
        headers: pessoa.cabecalhos,
      }),
    );
    return (await r.json()).data;
  };
  const pedirProcura = async () => {
    const estado = await sugestoes();
    return comando("procurarTarefasNaReuniao", {
      entity_id: documento,
      changes: {
        revision: { next: estado.revision },
        search_version: { next: estado.version },
        estimated_cents: { next: estado.estimated_cents },
      },
    });
  };
  const procurar = async () => {
    expect((await pedirProcura()).result).toBe("applied");
    await executor.executar();
    return sugestoes();
  };
  const revisar = async (novas: typeof transcricao.utterances) => {
    await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
      apagarDerivadosDaTranscricao(
        { banco, titular: pessoa.titular, fuso: fuso(ZONA), agora: ambiente.relogio.agora() },
        documento,
        2,
      ),
    );
    await ambiente.comoAdmin(
      "UPDATE drive_transcripts SET version=2, content=$3::jsonb WHERE owner_id=$1 AND id=$2",
      [
        pessoa.titular,
        documento,
        JSON.stringify({ ...transcricao, revision: 2, utterances: novas }),
      ],
    );
  };
  const autorizacao = await comando("autorizarFonteDaIa", {
    changes: { source: { next: { module: "arquivos" } }, policy: { next: "teste-1" } },
  });
  expect(autorizacao.result).toBe("applied");
  const tarefas = () =>
    ambiente.comoAdmin<{ id: string }>("SELECT id FROM tasks WHERE owner_id=$1 ORDER BY id", [
      pessoa.titular,
    ]);
  return {
    pessoa,
    documento,
    transcricao,
    simulador,
    respostas,
    executor,
    comando,
    sugestoes,
    pedirProcura,
    procurar,
    revisar,
    tarefas,
  };
}

const aceite = (item: Item) => ({
  entity_id: item.tarefa,
  observed_version: item.version,
  changes: {
    status: { seen: item.situacao, next: "aceita" },
    title: { seen: item.titulo, next: item.titulo },
    due_on: { seen: item.prazo, next: item.prazo },
    due_time: { seen: item.hora, next: item.hora },
  },
});
const recusa = (item: Item) => ({
  entity_id: item.tarefa,
  observed_version: item.version,
  changes: { status: { seen: item.situacao, next: "recusada" } },
});

it("[defeito] apagar a transcrição anota no diário a procura e a decisão que saem com ela", async () => {
  const c = await cenario([PROMESSA]);
  const [primeira] = (await c.procurar()).items as Item[];
  if (!primeira) throw new Error("Falta a sugestão.");
  expect((await c.comando("aceitarSugestao", aceite(primeira))).result).toBe("applied");
  const [antes] = await ambiente.comoAdmin<{ ultimo: string }>(
    "SELECT coalesce(max(change_number),0)::text AS ultimo FROM change_log WHERE owner_id=$1",
    [c.pessoa.titular],
  );
  await ambiente.banco.comoPessoa(c.pessoa.titular, (banco) =>
    sql`DELETE FROM drive_transcripts WHERE id = ${c.documento}`.execute(banco),
  );
  const linhas = await ambiente.comoAdmin<{ entity_type: string; entity_id: string }>(
    `SELECT entity_type, entity_id FROM change_log WHERE owner_id=$1 AND change_number > $2::bigint`,
    [c.pessoa.titular, antes?.ultimo],
  );
  expect(linhas).toEqual(
    expect.arrayContaining([
      { entity_type: "procuraDeTarefas", entity_id: c.documento },
      { entity_type: "sugestaoDeTarefa", entity_id: primeira.tarefa },
    ]),
  );
});

it("[defeito] a revisão que tira uma fala repetida não propõe de novo a que já virou tarefa", async () => {
  // As duas falas dizem o mesmo; a pessoa aceita a segunda.
  const c = await cenario([PROMESSA, PROMESSA]);
  const [, segunda] = (await c.procurar()).items as Item[];
  if (!segunda) throw new Error("Falta a segunda sugestão.");
  expect((await c.comando("aceitarSugestao", aceite(segunda))).result).toBe("applied");
  // A revisão conserva só a segunda fala, com o mesmo identificador e o mesmo texto.
  await c.revisar(c.transcricao.utterances.slice(1));
  expect((await c.procurar()).items).toEqual([]);
  expect(await c.tarefas()).toHaveLength(1);
});

it("[defeito] a recusada não volta na mesma revisão quando a procura devolve só ela", async () => {
  const c = await cenario([PROMESSA]);
  const fala = c.transcricao.utterances[0]?.id as string;
  const [enviar, ligar] = [
    { titulo: "Enviar a proposta", fala, quando: null },
    { titulo: "Ligar para a cliente", fala, quando: null },
  ];
  c.respostas.push(JSON.stringify({ tarefas: [enviar, ligar] }));
  const recusada = ((await c.procurar()).items as Item[]).find(
    ({ titulo }) => titulo === ligar.titulo,
  );
  if (!recusada) throw new Error("Falta a sugestão.");
  expect((await c.comando("recusarSugestao", recusa(recusada))).result).toBe("applied");
  c.respostas.push(JSON.stringify({ tarefas: [ligar] }));
  expect((await c.procurar()).items).toEqual([]);
});

it("[defeito] a procura que falha conserva as sugestões abertas da mesma revisão", async () => {
  const c = await cenario([PROMESSA]);
  const antes = (await c.procurar()).items as Item[];
  expect(antes).toHaveLength(1);
  c.simulador.programar({ tipo: "recusada" });
  const depois = await c.procurar();
  expect(depois.status).toBe("falhou");
  expect(depois.items.map(({ tarefa }: Item) => tarefa)).toEqual(antes.map(({ tarefa }) => tarefa));
});

it.each([
  ["amanhã às 3 da tarde", "15:00"],
  ["amanhã às 8 da noite", "20:00"],
])("[defeito] a hora de “%s” não vira madrugada nem manhã", (frase, certa) => {
  const { hora } = prazoDito(frase, "2026-03-16" as Parameters<typeof prazoDito>[1]);
  // Sem certeza, vale ficar sem hora; o que não vale é gravar outra.
  expect([certa, null]).toContain(hora);
});

it("[guarda] dois aceites ao mesmo tempo, de dois aparelhos, criam uma tarefa", async () => {
  const c = await cenario([PROMESSA]);
  const [item] = (await c.procurar()).items as Item[];
  if (!item) throw new Error("Falta a sugestão.");
  await Promise.all([
    c.comando("aceitarSugestao", aceite(item)),
    c.comando("aceitarSugestao", aceite(item)),
  ]);
  expect(await c.tarefas()).toEqual([{ id: item.tarefa }]);
});

it("[guarda] aceitar e recusar ao mesmo tempo deixa um só efeito", async () => {
  const c = await cenario([PROMESSA]);
  const [item] = (await c.procurar()).items as Item[];
  if (!item) throw new Error("Falta a sugestão.");
  const [aceita, recusada] = await Promise.all([
    c.comando("aceitarSugestao", aceite(item)),
    c.comando("recusarSugestao", recusa(item)),
  ]);
  expect([aceita.result, recusada.result].filter((um) => um === "applied")).toHaveLength(1);
  expect(await c.tarefas()).toHaveLength(aceita.result === "applied" ? 1 : 0);
});

it("[guarda] a autorização retirada durante a chamada descarta a resposta", async () => {
  const c = await cenario([PROMESSA]);
  const iniciada = Promise.withResolvers<void>();
  const liberar = Promise.withResolvers<void>();
  c.simulador.programar({ tipo: "esperar", iniciada: iniciada.resolve, ate: liberar.promise });
  expect((await c.pedirProcura()).result).toBe("applied");
  const execucao = c.executor.executar();
  try {
    await iniciada.promise;
    await ambiente.comoAdmin(
      "UPDATE ai_permissions SET enabled=false, version=version+1 WHERE owner_id=$1",
      [c.pessoa.titular],
    );
  } finally {
    liberar.resolve();
    await execucao;
  }
  expect(await c.sugestoes()).toMatchObject({ status: "falhou", items: [] });
  expect(
    await ambiente.comoAdmin(
      "SELECT 1 FROM meeting_derivatives WHERE owner_id=$1 AND kind='sugestoes'",
      [c.pessoa.titular],
    ),
  ).toEqual([]);
});
