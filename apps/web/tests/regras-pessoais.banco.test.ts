/** Regras pessoais que podem ser desfeitas (MC25-03, ADR 0126). Só dados sintéticos. */

import { AVISO_DA_REGRA } from "@app/assistente/servidor";
import { fuso } from "@app/base/tempo";
import { criarIaSimulada } from "@app/conectores/simulador-ia";
import { apagarDerivadosDaTranscricao, criarReunioesNoServidor } from "@app/reunioes/servidor";
import { criarApi } from "@app/servidor/api";
import { agendar, type Contexto, type ModuloNoServidor } from "@app/servidor/modulo";
import { criarExecutor } from "@app/servidor/trabalhos";
import { abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { criarResumoComIa } from "../servidor/resumo-ia.ts";

const ZONA = "America/Sao_Paulo";
const PROPOSTA = "Envio a proposta amanhã";
const RELATORIO = "Mando o relatório sexta-feira";
const DA_ANA = "Vou revisar o contrato amanhã";
const DO_SUGERIDO = "Entrego a planilha amanhã";

let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
});
afterAll(() => ambiente?.fechar());

type Quem = "marina" | "ana" | "sugerido";
type Fala = readonly [Quem, string];

const FALANTES = [
  { id: "marina", label: "Marina", labelStatus: "confirmed" },
  { id: "ana", label: "Ana", labelStatus: "confirmed" },
  // Mesmo nome, mas só sugerido: não conta até a pessoa confirmar.
  { id: "sugerido", label: "Marina", labelStatus: "suggested" },
];

interface Regra {
  id: string;
  version: number;
  status: string;
  notice: string | null;
  runs: {
    id: string;
    version: number;
    undone: boolean;
    reason: string | null;
    items: { id: string; version: number; title: string; status: string }[];
  }[];
}

async function cenario() {
  const pessoa = await ambiente.pessoa({ fuso: ZONA });
  const conexao = ambiente.novoId();
  const calendario = ambiente.novoId();
  await ambiente.comoAdmin(
    `INSERT INTO connections (owner_id, id, service, external_id, label, connected_at, changed_at,
       changed_channel)
     VALUES ($1, $2, 'google', 'conta-sintetica', 'Conta sintética', now(), now(), 'web')`,
    [pessoa.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO connection_permissions (owner_id, connection_id, permission) VALUES ($1, $2, 'consultar_eventos')",
    [pessoa.titular, conexao],
  );
  await ambiente.comoAdmin(
    `INSERT INTO google_calendars (owner_id, id, connection_id, external_id, name, changed_at,
       changed_channel)
     VALUES ($1, $2, $3, 'trabalho-sintetico', 'Trabalho', now(), 'web')`,
    [pessoa.titular, calendario, conexao],
  );

  const simulador = criarIaSimulada();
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
      tetoEmCentavos: 1000,
      provedor: simulador,
    },
  });
  const base: ModuloNoServidor[] = [
    ...MODULOS.filter(({ id }) => id !== "reunioes" && id !== "assistente"),
    criarReunioesNoServidor(ia.prever),
  ];
  const modulos: ModuloNoServidor[] = [
    ...base,
    ia.moduloComPerguntas({
      modulos: base,
      ids: ambiente.fontes.ids,
      seguidores: () => modulos,
      aoMudarRegra: (contexto, regra) =>
        agendar(contexto, {
          id: ambiente.novoId(),
          modulo: "avisos",
          tipo: AVISO_DA_REGRA,
          entidade: regra,
        }),
    }),
  ];
  const fontes = { ...ambiente.fontes, modulos };
  const api = criarApi(fontes);
  const executor = criarExecutor(fontes);

  const consultar = async (nome: string, parametros = "") => {
    const r = await api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/${nome}?${parametros}`, {
        headers: pessoa.cabecalhos,
      }),
    );
    return (await r.json()).data;
  };
  const perguntar = async (nome: string, corpo: Record<string, string>) => {
    const r = await api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/${nome}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(corpo),
      }),
    );
    return (await r.json()).data;
  };
  const comando = async (nome: string, dados: Record<string, unknown>) => {
    const r = await api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(pessoa.envelope(nome, dados)),
      }),
    );
    return (await r.json()).receipt as { result: string; code?: string };
  };

  const autorizar = async () => {
    const id = ambiente.novoId();
    const recibo = await comando("autorizarFonteDaIa", {
      entity_id: id,
      changes: { source: { next: { module: "arquivos" } }, policy: { next: "teste-1" } },
    });
    expect(recibo.result).toBe("applied");
    return id;
  };
  const escopo = (tarefas = "all") =>
    JSON.stringify({ calendar_id: calendario, name: "marina", tasks: tarefas });
  const criarRegra = (dados: { model?: string; scope?: string } = {}) =>
    comando("criarRegraPessoal", {
      entity_id: ambiente.novoId(),
      changes: {
        model: { next: dados.model ?? "reunioes.promessas" },
        scope: { next: dados.scope ?? escopo() },
      },
    });
  const regra = async () => {
    const [primeira] = (await consultar("regrasPessoais")).rules as Regra[];
    if (!primeira) throw new Error("Falta a regra.");
    return primeira;
  };
  const mudarRegra = async (status: "ativa" | "desligada") => {
    const atual = await regra();
    return comando("mudarRegraPessoal", {
      entity_id: atual.id,
      observed_version: atual.version,
      changes: { status: { seen: atual.status, next: status } },
    });
  };
  const desfazer = (
    nome: "desfazerExecucaoDaRegra" | "desfazerItemDaRegra",
    alvo: { id: string; version: number },
  ) =>
    comando(nome, {
      entity_id: alvo.id,
      observed_version: alvo.version,
      changes: {
        status: { seen: nome === "desfazerItemDaRegra" ? "criada" : "feita", next: "desfeita" },
      },
    });

  const naConta = <T>(fazer: (contexto: Contexto) => Promise<T>) =>
    ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
      fazer({ banco, titular: pessoa.titular, fuso: fuso(ZONA), agora: ambiente.relogio.agora() }),
    );

  /** Grava a transcrição ligada ao calendário, como fica depois de publicada. */
  async function guardar(falas: readonly Fala[]) {
    const documento = ambiente.novoId();
    const transcricao = {
      revision: 1,
      startedAt: "2026-03-16T13:00:00Z",
      speakers: FALANTES,
      utterances: falas.map(([speakerId, text], i) => ({
        id: ambiente.novoId(),
        speakerId,
        startMs: i * 1000,
        endMs: i * 1000 + 500,
        text,
        flags: [],
      })),
    };
    const texto = JSON.stringify(transcricao);
    await ambiente.comoAdmin(
      "INSERT INTO drive_entries (owner_id,id,name,modified_at,channel) VALUES ($1,$2,'Reunião sintética',now(),'timbro')",
      [pessoa.titular, documento],
    );
    await ambiente.comoAdmin(
      "INSERT INTO drive_transcripts (owner_id,id,content,stored_size) VALUES ($1,$2,$3::jsonb,$4)",
      [pessoa.titular, documento, texto, Buffer.byteLength(texto)],
    );
    await ambiente.comoAdmin(
      `INSERT INTO meeting_event_links (owner_id, document_id, calendar_id, occurrence_key,
         occurrence_version, starts_at, ends_at, changed_at, changed_channel)
       VALUES ($1, $2, $3, $4, '1', '2026-03-16T13:00:00Z', '2026-03-16T14:00:00Z', now(), 'web')`,
      [pessoa.titular, documento, calendario, documento],
    );
    return documento;
  }
  const avisarChegada = (documento: ReturnType<typeof ambiente.novoId>) =>
    naConta((contexto) => ia.aoChegarTranscricao(contexto, documento));
  async function chegar(falas: readonly Fala[]) {
    const documento = await guardar(falas);
    await avisarChegada(documento);
    await executor.executar();
    return documento;
  }
  /** A pessoa pede a procura na tela. */
  async function procurar(documento: ReturnType<typeof ambiente.novoId>) {
    const atual = await consultar("sugestoesDaReuniao", `id=${documento}&estimate=1`);
    const recibo = await comando("procurarTarefasNaReuniao", {
      entity_id: documento,
      observed_version: null,
      changes: {
        revision: { next: atual.revision },
        search_version: { next: atual.version },
        estimated_cents: { next: atual.estimated_cents },
      },
    });
    expect(recibo.result).toBe("applied");
    await executor.executar();
    await executor.executar();
  }
  /** A revisão como a publicação a grava: o texto novo primeiro, depois o descarte do derivado. */
  async function publicarRevisao(
    documento: ReturnType<typeof ambiente.novoId>,
    mudar: (transcricao: {
      speakers: { id: string; label: string; labelStatus: string }[];
      utterances: { speakerId: string; text: string }[];
    }) => void,
  ) {
    const [linha] = await ambiente.comoAdmin<{ content: never }>(
      "SELECT content FROM drive_transcripts WHERE owner_id=$1 AND id=$2",
      [pessoa.titular, documento],
    );
    const transcricao = structuredClone(linha?.content) as never as Parameters<typeof mudar>[0] & {
      revision: number;
    };
    transcricao.revision += 1;
    mudar(transcricao);
    await ambiente.comoAdmin(
      "UPDATE drive_transcripts SET version=$3, content=$4::jsonb WHERE owner_id=$1 AND id=$2",
      [pessoa.titular, documento, transcricao.revision, JSON.stringify(transcricao)],
    );
    await naConta((contexto) =>
      apagarDerivadosDaTranscricao(contexto, documento, transcricao.revision),
    );
    await avisarChegada(documento);
    await executor.executar();
  }
  const tarefas = () =>
    ambiente.comoAdmin<{ id: string; title: string }>(
      `SELECT id, title FROM tasks WHERE owner_id=$1 AND deleted_at IS NULL
       ORDER BY title, id`,
      [pessoa.titular],
    );
  const titulos = async () => (await tarefas()).map(({ title }) => title);

  return {
    pessoa,
    calendario,
    simulador,
    modulos,
    executor,
    naConta,
    consultar,
    perguntar,
    comando,
    autorizar,
    escopo,
    criarRegra,
    regra,
    mudarRegra,
    desfazer,
    guardar,
    avisarChegada,
    chegar,
    procurar,
    publicarRevisao,
    tarefas,
    titulos,
  };
}

/** A conta já com a IA autorizada e a regra do calendário Trabalho ligada. */
async function comRegra() {
  const c = await cenario();
  const permissao = await c.autorizar();
  expect((await c.criarRegra()).result).toBe("applied");
  return { ...c, permissao };
}

const REUNIAO: readonly Fala[] = [
  ["marina", PROPOSTA],
  ["marina", RELATORIO],
  ["ana", DA_ANA],
  ["sugerido", DO_SUGERIDO],
];

it("cadastra o que a pessoa prometeu, com a marca da regra, e não o que é de outra", async () => {
  const c = await comRegra();
  await c.chegar(REUNIAO);
  expect(await c.titulos()).toEqual([PROPOSTA, RELATORIO]);
  const [primeira] = await c.tarefas();
  expect((await c.consultar("origemDaReuniao", `id=${primeira?.id}`)).origem).toMatchObject({
    regra: true,
  });
  const regra = await c.regra();
  expect(regra.runs).toHaveLength(1);
  expect(regra.runs[0]?.items.map(({ title, status }) => [title, status]).sort()).toEqual([
    [PROPOSTA, "criada"],
    [RELATORIO, "criada"],
  ]);
});

it("a mesma sugestão processada duas vezes cria uma tarefa", async () => {
  const c = await comRegra();
  const documento = await c.chegar(REUNIAO);
  await c.avisarChegada(documento);
  await c.executor.executar();
  expect(await c.titulos()).toEqual([PROPOSTA, RELATORIO]);
  expect((await c.regra()).runs).toHaveLength(1);
  // A reunião já analisada não é paga de novo.
  expect(c.simulador.chamadas).toHaveLength(1);
});

it("a regra não escolhe ação externa nem financeira, nem por pedido direto", async () => {
  const c = await cenario();
  await c.autorizar();
  for (const model of ["financas.pagar", "clickup.criar", "cofre.abrir"])
    expect((await c.criarRegra({ model })).result).toBe("rejected");
  const comAcao = JSON.stringify({ ...JSON.parse(c.escopo()), action: "financas.pagar" });
  expect((await c.criarRegra({ scope: comAcao })).result).toBe("rejected");
  expect((await c.consultar("regrasPessoais")).rules).toEqual([]);
});

it("desfazer tira só o que a regra criou e a pessoa não alterou", async () => {
  const c = await comRegra();
  await c.chegar(REUNIAO);
  const mantida = (await c.tarefas()).find(({ title }) => title === RELATORIO);
  if (!mantida) throw new Error("Falta a tarefa.");
  const edicao = await c.comando("editarTarefa", {
    entity_id: mantida.id,
    observed_version: 1,
    changes: { title: { seen: RELATORIO, next: "Relatório revisado" } },
  });
  expect(edicao.result).toBe("applied");
  const [execucao] = (await c.regra()).runs;
  if (!execucao) throw new Error("Falta a execução.");
  expect((await c.desfazer("desfazerExecucaoDaRegra", execucao)).result).toBe("applied");
  expect(await c.titulos()).toEqual(["Relatório revisado"]);
  const [depois] = (await c.regra()).runs;
  expect(depois?.undone).toBe(true);
  expect(depois?.items.map(({ title, status }) => [title, status]).sort()).toEqual([
    [PROPOSTA, "desfeita"],
    [RELATORIO, "mantida"],
  ]);
});

it("desfazer um item deixa o outro", async () => {
  const c = await comRegra();
  const documento = await c.chegar(REUNIAO);
  const item = (await c.regra()).runs[0]?.items.find(({ title }) => title === PROPOSTA);
  if (!item) throw new Error("Falta o item.");
  expect((await c.desfazer("desfazerItemDaRegra", item)).result).toBe("applied");
  expect(await c.titulos()).toEqual([RELATORIO]);
  // O desfeito não volta quando a reunião é processada de novo.
  await c.avisarChegada(documento);
  await c.executor.executar();
  expect(await c.titulos()).toEqual([RELATORIO]);
});

it("três execuções desfeitas na semana pausam a regra e explicam", async () => {
  const c = await comRegra();
  for (let vez = 1; vez <= 3; vez++) {
    await c.chegar([["marina", `Envio o documento ${vez} amanhã`]]);
    const execucao = (await c.regra()).runs.find(({ undone }) => !undone);
    if (!execucao) throw new Error("Falta a execução.");
    expect((await c.desfazer("desfazerExecucaoDaRegra", execucao)).result).toBe("applied");
  }
  expect(await c.regra()).toMatchObject({ status: "pausada", notice: "pausada" });
  await c.chegar([["marina", "Envio o documento 4 amanhã"]]);
  expect(await c.tarefas()).toEqual([]);
  // Religada, começa a contar de novo.
  ambiente.relogio.avancar(60_000);
  expect((await c.mudarRegra("ativa")).result).toBe("applied");
  await c.chegar([["marina", "Envio o documento 5 amanhã"]]);
  expect(await c.titulos()).toEqual(["Envio o documento 5 amanhã"]);
});

it("perder a permissão da fonte suspende a regra, avisa e não lê a reunião", async () => {
  const c = await comRegra();
  const recibo = await c.comando("alterarFonteDaIa", {
    entity_id: c.permissao,
    observed_version: 1,
    changes: { enabled: { seen: true, next: false } },
  });
  expect(recibo.result).toBe("applied");
  expect(await c.regra()).toMatchObject({ status: "suspensa", notice: "suspensa" });
  await c.chegar(REUNIAO);
  expect(await c.tarefas()).toEqual([]);
  expect(c.simulador.chamadas).toHaveLength(0);
  expect(await c.mudarRegra("ativa")).toMatchObject({
    result: "rejected",
    code: "fonte_sem_permissao",
  });
});

it("a regra que parou aparece na central de avisos", async () => {
  const c = await comRegra();
  const recibo = await c.comando("alterarFonteDaIa", {
    entity_id: c.permissao,
    observed_version: 1,
    changes: { enabled: { seen: true, next: false } },
  });
  expect(recibo.result).toBe("applied");
  await c.executor.executar();
  const { proximos, historico } = await c.consultar("centralDeAvisos");
  expect([...proximos, ...historico]).toContainEqual(
    expect.objectContaining({
      tipo: "regrapessoal",
      titulo: "Regra suspensa: ela perdeu a permissão de ler a fonte",
    }),
  );
});

it("desligar vale para a chegada que já estava na fila", async () => {
  const c = await comRegra();
  await c.avisarChegada(await c.guardar(REUNIAO));
  expect((await c.mudarRegra("desligada")).result).toBe("applied");
  await c.executor.executar();
  expect(await c.tarefas()).toEqual([]);
  expect(c.simulador.chamadas).toHaveLength(0);
});

it("desligar vale para a procura que a regra já tinha pedido", async () => {
  const c = await comRegra();
  const documento = await c.guardar(REUNIAO);
  const modelo = c.modulos.find(({ id }) => id === "reunioes")?.regras?.[0];
  await c.naConta(async (contexto) => {
    const falas = await modelo?.trechosDoEscopo(contexto, JSON.parse(c.escopo()), documento);
    expect(falas).not.toHaveLength(0);
    await modelo?.analisar(contexto, documento, 100, ambiente.novoId, falas ?? []);
  });
  expect((await c.mudarRegra("desligada")).result).toBe("applied");
  await c.executor.executar();
  expect(c.simulador.chamadas).toHaveLength(0);
  expect(await c.tarefas()).toEqual([]);
});

it("passar do limite do dia não cria o item e avisa", async () => {
  const c = await comRegra();
  await c.chegar(
    Array.from({ length: 21 }, (_, i) => ["marina", `Envio o documento ${i + 1} amanhã`] as const),
  );
  expect(await c.tarefas()).toHaveLength(20);
  const regra = await c.regra();
  expect(regra.notice).toBe("limite");
  const situacoes = regra.runs[0]?.items.map(({ status }) => status);
  expect(situacoes?.filter((status) => status === "limite")).toHaveLength(1);
});

it("a prévia mostra o que a regra teria feito na última semana, sem gravar nada", async () => {
  const c = await cenario();
  await c.autorizar();
  const documento = await c.guardar(REUNIAO);
  const antes = await c.perguntar("previaDaRegra", {
    model: "reunioes.promessas",
    scope: c.escopo(),
  });
  expect(antes).toMatchObject({ items: [], without_search: 1 });

  const estado = await c.consultar("sugestoesDaReuniao", `id=${documento}&estimate=1`);
  await c.comando("procurarTarefasNaReuniao", {
    entity_id: documento,
    changes: {
      revision: { next: estado.revision },
      search_version: { next: estado.version },
      estimated_cents: { next: estado.estimated_cents },
    },
  });
  await c.executor.executar();
  const depois = await c.perguntar("previaDaRegra", {
    model: "reunioes.promessas",
    scope: c.escopo(),
  });
  expect(depois.without_search).toBe(0);
  expect(depois.items.map(({ title }: { title: string }) => title).sort()).toEqual([
    PROPOSTA,
    RELATORIO,
  ]);
  expect(await c.tarefas()).toEqual([]);
});

it("B não vê, não desliga e não desfaz a regra de A", async () => {
  const a = await comRegra();
  await a.chegar(REUNIAO);
  const deA = await a.regra();
  const [execucao] = deA.runs;
  const item = execucao?.items[0];
  if (!execucao || !item) throw new Error("Falta a execução.");

  const b = await cenario();
  expect((await b.consultar("regrasPessoais")).rules).toEqual([]);
  const desligar = await b.comando("mudarRegraPessoal", {
    entity_id: deA.id,
    observed_version: deA.version,
    changes: { status: { seen: "ativa", next: "desligada" } },
  });
  expect(desligar.result).toBe("rejected");
  expect((await b.desfazer("desfazerExecucaoDaRegra", execucao)).result).toBe("rejected");
  expect((await b.desfazer("desfazerItemDaRegra", item)).result).toBe("rejected");

  expect((await a.regra()).status).toBe("ativa");
  expect(await a.titulos()).toEqual([PROPOSTA, RELATORIO]);
});

it("a regra e o histórico saem na cópia e somem com a exclusão da conta", async () => {
  const c = await comRegra();
  await c.chegar(REUNIAO);
  const dados = c.modulos.find(({ id }) => id === "assistente")?.dadosDaConta;
  if (!dados || dados.soNoAplicativo) throw new Error("Falta a cópia do assistente.");
  const copia = (await c.naConta((contexto) => dados.exportar(contexto))) as {
    regras: unknown[];
    execucoes: unknown[];
    itens: { title: string }[];
  };
  expect(copia.regras).toHaveLength(1);
  expect(copia.execucoes).toHaveLength(1);
  expect(copia.itens.map(({ title }) => title).sort()).toEqual([PROPOSTA, RELATORIO]);

  await c.naConta((contexto) => dados.excluirDoTitular(contexto));
  for (const tabela of ["personal_rules", "personal_rule_runs", "personal_rule_items"])
    expect(
      await ambiente.comoAdmin(`SELECT id FROM ${tabela} WHERE owner_id=$1`, [c.pessoa.titular]),
      tabela,
    ).toEqual([]);
});

/** O texto de cada fala que saiu para a IA numa chamada. */
const enviado = (chamada: readonly { texto: string }[] | undefined) =>
  (chamada ?? []).flatMap(({ texto }) =>
    (JSON.parse(texto) as { texto: string }[]).map((fala) => fala.texto),
  );

it("a procura da regra envia só as falas da própria pessoa, com o nome confirmado", async () => {
  const c = await comRegra();
  await c.chegar(REUNIAO);
  expect(c.simulador.chamadas).toHaveLength(1);
  expect(enviado(c.simulador.chamadas[0])).toEqual([PROPOSTA, RELATORIO]);
});

it("a tela sabe quando a regra leu só as falas da pessoa", async () => {
  const c = await comRegra();
  const documento = await c.chegar(REUNIAO);
  const sugestoes = () => c.consultar("sugestoesDaReuniao", `id=${documento}`);
  expect((await sugestoes()).sent_all).toBe(false);
  await c.procurar(documento);
  expect((await sugestoes()).sent_all).toBe(true);
});

it("reunião sem fala confirmada da pessoa não paga análise", async () => {
  const c = await comRegra();
  await c.chegar([
    ["ana", DA_ANA],
    ["sugerido", DO_SUGERIDO],
  ]);
  expect(c.simulador.chamadas).toHaveLength(0);
  expect((await c.regra()).notice).toBeNull();
});

it("a procura pedida à mão não aciona regra, e a chegada seguinte age sobre ela", async () => {
  const c = await comRegra();
  const documento = await c.guardar(REUNIAO);
  await c.procurar(documento);
  expect(await c.titulos()).toEqual([]);
  expect((await c.regra()).runs).toEqual([]);
  await c.avisarChegada(documento);
  await c.executor.executar();
  expect(await c.titulos()).toEqual([PROPOSTA, RELATORIO]);
  expect(c.simulador.chamadas).toHaveLength(1);
});

it("revisão que só troca o nome de outro falante não paga outra análise", async () => {
  const c = await comRegra();
  const documento = await c.chegar(REUNIAO);
  await c.publicarRevisao(documento, ({ speakers }) => {
    const ana = speakers.find(({ id }) => id === "ana");
    if (ana) ana.label = "Ana Paula";
  });
  expect(c.simulador.chamadas).toHaveLength(1);
  expect((await c.consultar("sugestoesDaReuniao", `id=${documento}`)).status).toBe("pronto");
  expect(await c.titulos()).toEqual([PROPOSTA, RELATORIO]);
});

it("revisão que muda uma fala enviada paga outra análise", async () => {
  const c = await comRegra();
  const documento = await c.chegar(REUNIAO);
  await c.publicarRevisao(documento, ({ utterances }) => {
    if (utterances[1]) utterances[1].text = "Mando o relatório na segunda-feira";
  });
  expect(c.simulador.chamadas).toHaveLength(2);
});

it("desfazer mantém a tarefa que ganhou lembrete ou horário na semana", async () => {
  const c = await comRegra();
  await c.chegar([
    ["marina", PROPOSTA],
    ["marina", RELATORIO],
    ["marina", "Entrego o orçamento amanhã"],
  ]);
  const de = async (titulo: string) => {
    const achada = (await c.tarefas()).find(({ title }) => title === titulo);
    if (!achada) throw new Error("Falta a tarefa.");
    return achada.id;
  };
  expect(
    await c.comando("marcarAviso", {
      entity_id: await de(PROPOSTA),
      changes: { item_type: { next: "tarefa" }, lead: { next: "na_hora" }, hour: { next: null } },
    }),
  ).toMatchObject({ result: "applied" });
  expect(
    await c.comando("criarReserva", {
      entity_id: ambiente.novoId(),
      changes: {
        task_id: { next: await de(RELATORIO) },
        quando: {
          next: { date: "2026-03-17", time: "14:00", time_zone: ZONA, duration_minutes: 30 },
        },
      },
    }),
  ).toMatchObject({ result: "applied" });
  const [execucao] = (await c.regra()).runs;
  if (!execucao) throw new Error("Falta a execução.");
  expect((await c.desfazer("desfazerExecucaoDaRegra", execucao)).result).toBe("applied");
  expect(await c.titulos()).toEqual([PROPOSTA, RELATORIO]);
  const [depois] = (await c.regra()).runs;
  expect(depois?.items.map(({ title, status }) => [title, status]).sort()).toEqual(
    [
      [PROPOSTA, "mantida"],
      [RELATORIO, "mantida"],
      ["Entrego o orçamento amanhã", "desfeita"],
    ].sort(),
  );
});

it("religar uma regra igual a outra ligada é recusado", async () => {
  const c = await comRegra();
  const antiga = await c.regra();
  expect((await c.mudarRegra("desligada")).result).toBe("applied");
  ambiente.relogio.avancar(60_000);
  const scope = JSON.stringify({ ...JSON.parse(c.escopo()), name: "  MARINA " });
  expect((await c.criarRegra({ scope })).result).toBe("applied");
  const desligada = ((await c.consultar("regrasPessoais")).rules as Regra[]).find(
    ({ id }) => id === antiga.id,
  );
  expect(
    await c.comando("mudarRegraPessoal", {
      entity_id: antiga.id,
      observed_version: desligada?.version,
      changes: { status: { seen: "desligada", next: "ativa" } },
    }),
  ).toMatchObject({ result: "rejected", code: "regra_existente" });
});

it("a chegada com a procura manual em curso espera por ela, e avisa se ela falhar", async () => {
  for (const falha of [false, true]) {
    const c = await comRegra();
    const documento = await c.guardar(REUNIAO);
    const atual = await c.consultar("sugestoesDaReuniao", `id=${documento}&estimate=1`);
    if (falha) c.simulador.programar({ tipo: "recusada" });
    const recibo = await c.comando("procurarTarefasNaReuniao", {
      entity_id: documento,
      observed_version: null,
      changes: {
        revision: { next: atual.revision },
        search_version: { next: atual.version },
        estimated_cents: { next: atual.estimated_cents },
      },
    });
    expect(recibo.result).toBe("applied");
    const modelo = c.modulos.find(({ id }) => id === "reunioes")?.regras?.[0];
    await c.naConta(async (contexto) => {
      const falas = await modelo?.trechosDoEscopo(contexto, JSON.parse(c.escopo()), documento);
      await modelo?.analisar(contexto, documento, 100, ambiente.novoId, falas ?? []);
    });
    await c.executor.executar();
    await c.executor.executar();
    expect(c.simulador.chamadas).toHaveLength(1);
    expect(await c.titulos()).toEqual(falha ? [] : [PROPOSTA, RELATORIO]);
    expect((await c.regra()).notice).toBe(falha ? "sem_busca" : null);
  }
});

it("a recusa seguida de revisão que só confirma o nome não recria a tarefa", async () => {
  const c = await comRegra();
  const documento = await c.chegar([
    ["sugerido", DO_SUGERIDO],
    ["sugerido", PROPOSTA],
  ]);
  await c.procurar(documento);
  const sugestoes = await c.consultar("sugestoesDaReuniao", `id=${documento}`);
  const item = (sugestoes.items as { tarefa: string; titulo: string; version: number }[]).find(
    ({ titulo }) => titulo === DO_SUGERIDO,
  );
  if (!item) throw new Error("Falta a sugestão.");
  expect(
    await c.comando("recusarSugestao", {
      entity_id: item.tarefa,
      observed_version: item.version,
      changes: { status: { seen: "aberta", next: "recusada" } },
    }),
  ).toMatchObject({ result: "applied" });
  await c.publicarRevisao(documento, ({ speakers }) => {
    const sugerido = speakers.find(({ id }) => id === "sugerido");
    if (sugerido) sugerido.labelStatus = "confirmed";
  });
  // A regra agiu sobre a revisão, sem pagar de novo, e deixou de fora a fala recusada.
  expect(await c.titulos()).toEqual([PROPOSTA]);
  expect(c.simulador.chamadas).toHaveLength(1);
});

it("com a reunião na lixeira, o histórico não lê o título guardado nela", async () => {
  const c = await comRegra();
  const documento = await c.chegar([["marina", PROPOSTA]]);
  const [tarefa] = await c.tarefas();
  expect(
    await c.comando("editarTarefa", {
      entity_id: tarefa?.id,
      observed_version: 1,
      changes: { title: { seen: PROPOSTA, next: "Proposta revisada" } },
    }),
  ).toMatchObject({ result: "applied" });
  const titulos = async () => (await c.regra()).runs[0]?.items.map(({ title }) => title);
  expect(await titulos()).toEqual([PROPOSTA]);
  expect(
    await c.comando("excluirItemDoDrive", { entity_id: documento, observed_version: 1 }),
  ).toMatchObject({ result: "applied" });
  expect(await titulos()).toEqual(["Proposta revisada"]);
});
