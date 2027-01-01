import { fuso } from "@app/base/tempo";
import { abrirAmbiente } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import exemplo from "../../../contracts/timbro/v1/transcricao.exemplo.json" with { type: "json" };
import { fonteDeOcorrenciasDeTranscricao } from "../servidor/fonte-de-transcricao.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
});
afterAll(() => ambiente?.fechar());

it("lê somente a transcrição da conta, preserva o texto e recusa outra conta", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const id = ambiente.novoId();
  const conteudo = {
    ...exemplo,
    utterances: exemplo.utterances.map((fala, i) =>
      i === 0 ? { ...fala, text: "<script>texto sintético</script>" } : fala,
    ),
  };
  await ambiente.comoAdmin(
    "INSERT INTO drive_entries (owner_id, id, name, modified_at, channel) VALUES ($1, $2, 'Reunião sintética', now(), 'timbro')",
    [a.titular, id],
  );
  await ambiente.comoAdmin(
    "INSERT INTO drive_transcripts (owner_id, id, content, stored_size) VALUES ($1, $2, $3::jsonb, $4)",
    [a.titular, id, JSON.stringify(conteudo), Buffer.byteLength(JSON.stringify(conteudo))],
  );
  const cabecalho = await a.consulta("detalheDaTranscricao", { id });
  expect(cabecalho.status).toBe(200);
  expect(cabecalho.corpo.data).toMatchObject({
    title: conteudo.title,
    speakers: conteudo.speakers,
  });
  const pagina = await a.consulta("trechosDaTranscricao", { id, offset: "0" });
  expect(pagina.status).toBe(200);
  expect(pagina.corpo.data.items).toContainEqual(
    expect.objectContaining({ kind: "fala", text: "<script>texto sintético</script>" }),
  );
  expect((await b.consulta("detalheDaTranscricao", { id })).status).toBe(404);
  expect((await b.consulta("trechosDaTranscricao", { id, offset: "0" })).status).toBe(404);
  // O identificador de A e um inexistente têm o mesmo resultado para B, sem revelar o título.
  const ausente = ambiente.novoId();
  for (const nome of ["detalheDaTranscricao", "trechosDaTranscricao"] as const) {
    const params: Record<string, string> = nome === "trechosDaTranscricao" ? { offset: "0" } : {};
    const deAParaB = await b.consulta(nome, { ...params, id });
    const semDono = await b.consulta(nome, { ...params, id: ausente });
    expect(deAParaB.status).toBe(semDono.status);
    expect(deAParaB.corpo.error?.code).toBe(semDono.corpo.error?.code);
    expect(JSON.stringify(deAParaB.corpo)).not.toContain(conteudo.title);
    expect(JSON.stringify(deAParaB.corpo)).not.toContain("texto sintético");
  }
  const aparelho = "a".repeat(43);
  await ambiente.comoAdmin(
    `INSERT INTO identity.device (owner_id, client_id, id, name, app_version, last_contact_at)
     VALUES ($1, 'timbro', $2, 'Aparelho sintético', '0.1.0', now())`,
    [a.titular, aparelho],
  );
  const encerramento = await a.comando("encerrarConexaoDeTranscricao", {
    changes: { device_id: { next: aparelho } },
  });
  expect(encerramento.corpo.receipt.result).toBe("applied");
  expect((await a.consulta("detalheDaTranscricao", { id })).status).toBe(200);
  expect(
    (await a.consulta("trechosDaTranscricao", { id, offset: "0" })).corpo.data.items,
  ).toContainEqual(
    expect.objectContaining({ kind: "fala", text: "<script>texto sintético</script>" }),
  );
  await ambiente.comoAdmin(
    "UPDATE drive_entries SET trash_id = id, deleted_at = now() WHERE owner_id = $1 AND id = $2",
    [a.titular, id],
  );
  expect((await a.consulta("detalheDaTranscricao", { id })).status).toBe(404);
});

it("divide uma fala extensa e preserva todos os caracteres", async () => {
  const pessoa = await ambiente.pessoa();
  const id = ambiente.novoId();
  const texto = "á🟦".repeat(9000);
  const fala = exemplo.utterances[0];
  if (!fala) throw new Error("Exemplo sem fala.");
  const conteudo = { ...exemplo, utterances: [{ ...fala, text: texto }], gaps: [] };
  await ambiente.comoAdmin(
    "INSERT INTO drive_entries (owner_id, id, name, modified_at, channel) VALUES ($1, $2, 'Reunião longa', now(), 'timbro')",
    [pessoa.titular, id],
  );
  await ambiente.comoAdmin(
    "INSERT INTO drive_transcripts (owner_id, id, content, stored_size) VALUES ($1, $2, $3::jsonb, $4)",
    [pessoa.titular, id, JSON.stringify(conteudo), Buffer.byteLength(JSON.stringify(conteudo))],
  );
  const pagina = await pessoa.consulta("trechosDaTranscricao", { id, offset: "0" });
  expect(pagina.status).toBe(200);
  expect(pagina.corpo.data.items.map((item: { text: string }) => item.text).join("")).toBe(texto);
  expect(pagina.corpo.data.items.length).toBeGreaterThan(1);
});

it("ordena transcrições pela data de início da reunião", async () => {
  const pessoa = await ambiente.pessoa();
  const antiga = ambiente.novoId();
  const recente = ambiente.novoId();
  for (const [id, name, startedAt] of [
    [antiga, "A reunião antiga", "2026-01-01T12:00:00Z"],
    [recente, "Z reunião recente", "2026-02-01T12:00:00Z"],
  ]) {
    const conteudo = { ...exemplo, startedAt };
    await ambiente.comoAdmin(
      "INSERT INTO drive_entries (owner_id, id, name, modified_at, channel) VALUES ($1, $2, $3, now(), 'timbro')",
      [pessoa.titular, id, name],
    );
    await ambiente.comoAdmin(
      "INSERT INTO drive_transcripts (owner_id, id, content, stored_size) VALUES ($1, $2, $3::jsonb, $4)",
      [pessoa.titular, id, JSON.stringify(conteudo), Buffer.byteLength(JSON.stringify(conteudo))],
    );
  }
  const resposta = await pessoa.consulta("drive");
  expect(resposta.status).toBe(200);
  expect(resposta.corpo.data.items.map((item: { id: string }) => item.id)).toEqual([
    recente,
    antiga,
  ]);
});

it("paginação preserva a ordem e todos os trechos além de uma página", async () => {
  const pessoa = await ambiente.pessoa();
  const id = ambiente.novoId();
  const modelo = exemplo.utterances[0];
  if (!modelo) throw new Error("Exemplo sem fala.");
  const utterances = Array.from({ length: 205 }, (_, indice) => ({
    ...modelo,
    id: `00000000-0000-4000-8000-${String(indice + 1).padStart(12, "0")}`,
    startMs: indice * 1000,
    endMs: indice * 1000 + 900,
    text: `Fala sintética ${indice + 1}`,
  }));
  const conteudo = { ...exemplo, utterances, gaps: [] };
  await ambiente.comoAdmin(
    "INSERT INTO drive_entries (owner_id, id, name, modified_at, channel) VALUES ($1, $2, 'Reunião paginada', now(), 'timbro')",
    [pessoa.titular, id],
  );
  await ambiente.comoAdmin(
    "INSERT INTO drive_transcripts (owner_id, id, content, stored_size) VALUES ($1, $2, $3::jsonb, $4)",
    [pessoa.titular, id, JSON.stringify(conteudo), Buffer.byteLength(JSON.stringify(conteudo))],
  );
  const primeira = await pessoa.consulta("trechosDaTranscricao", { id, offset: "0" });
  expect(primeira.status).toBe(200);
  expect(primeira.corpo.data.items).toHaveLength(200);
  expect(primeira.corpo.data.nextOffset).toBe(200);
  const segunda = await pessoa.consulta("trechosDaTranscricao", { id, offset: "200" });
  expect(segunda.status).toBe(200);
  expect(segunda.corpo.data.nextOffset).toBeNull();
  expect(
    [...primeira.corpo.data.items, ...segunda.corpo.data.items].map(
      (item: { text: string }) => item.text,
    ),
  ).toEqual(utterances.map(({ text }) => text));
});

it("oferece eventos próximos e grava só a escolha explícita do titular", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const documento = ambiente.novoId();
  const conexao = ambiente.novoId();
  const calendario = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO drive_entries (owner_id,id,name,modified_at,channel) VALUES ($1,$2,'Reunião sintética',now(),'timbro')",
    [a.titular, documento],
  );
  await ambiente.comoAdmin(
    "INSERT INTO drive_transcripts (owner_id,id,content,stored_size) VALUES ($1,$2,$3::jsonb,$4)",
    [a.titular, documento, JSON.stringify(exemplo), Buffer.byteLength(JSON.stringify(exemplo))],
  );
  await ambiente.comoAdmin(
    "INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel) VALUES ($1,$2,'google','sintetica','Sintética',now(),now(),'web')",
    [a.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO connection_permissions (owner_id,connection_id,permission) VALUES ($1,$2,'consultar_eventos')",
    [a.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,changed_at,changed_channel) VALUES ($1,$2,$3,'sintetico','Trabalho',now(),'web')",
    [a.titular, calendario, conexao],
  );
  const inicio = "2027-03-16T13:00:00.000Z";
  const fim = "2027-03-16T14:00:00.000Z";
  const eventos = ["primeiro", "segundo"].map((ocorrencia) => ({
    calendario,
    ocorrencia,
    versao: "versao-1",
    titulo: "Reunião sintética",
    inicio,
    fim,
  }));
  const fonte = {
    calendarios: async () => [{ id: calendario, nome: "Trabalho" }],
    ocorrencias: async () => eventos,
    ocorrencia: async () => ({ existe: true, versao: "versao-1" }),
  };
  const { criarApi } = await import("@app/servidor/api");
  const { criarReunioesNoServidor } = await import("@app/reunioes/servidor");
  const api = criarApi({
    ...ambiente.fontes,
    modulos: MODULOS.map((modulo) =>
      modulo.id === "reunioes" ? criarReunioesNoServidor(undefined, undefined, fonte) : modulo,
    ),
  });
  const consultar = (pessoa: typeof a) =>
    api.tratar(
      new Request(
        `http://localhost:3000/api/v1/consultas/candidatosDeVinculoDeTranscricao?id=${documento}`,
        { headers: pessoa.cabecalhos },
      ),
    );
  const consulta = await consultar(a);
  expect(consulta.status).toBe(200);
  expect((await consulta.json()).data.candidates).toHaveLength(2);
  expect((await consultar(b)).status).toBe(404);
  expect(
    await ambiente.comoAdmin("SELECT document_id FROM meeting_event_links WHERE owner_id=$1", [
      a.titular,
    ]),
  ).toEqual([]);
  const campos = {
    calendar_id: calendario,
    occurrence_key: "segundo",
    occurrence_version: "versao-1",
    starts_at: inicio,
    ends_at: fim,
  };
  const enviar = (pessoa: typeof a) =>
    api.tratar(
      new Request("http://localhost:3000/api/v1/comandos", {
        method: "POST",
        headers: {
          ...pessoa.cabecalhos,
          "content-type": "application/json",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify(
          pessoa.envelope("vincularTranscricaoAoEvento", {
            entity_id: documento,
            changes: Object.fromEntries(
              Object.entries(campos).map(([campo, next]) => [campo, { next }]),
            ),
          }),
        ),
      }),
    );
  const recusa = await enviar(b);
  expect((await recusa.json()).receipt.result).toBe("rejected");
  const escolha = await enviar(a);
  expect((await escolha.json()).receipt.result).toBe("applied");
  expect(
    await ambiente.comoAdmin(
      "SELECT occurrence_key FROM meeting_event_links WHERE owner_id=$1 AND document_id=$2",
      [a.titular, documento],
    ),
  ).toEqual([{ occurrence_key: "segundo" }]);

  const exata = { calendario, ocorrencia: "segundo" };
  const consultarOcorrencia = async (pessoa: typeof a, params: typeof exata) => {
    const resposta = await ambiente.api.tratar(
      new Request("http://localhost:3000/api/v1/consultas/transcricaoDaOcorrencia", {
        method: "POST",
        headers: {
          ...pessoa.cabecalhos,
          origin: "http://localhost:3000",
          "content-type": "application/json",
        },
        body: JSON.stringify(params),
      }),
    );
    return { status: resposta.status, corpo: await resposta.json() };
  };
  const daOcorrencia = await consultarOcorrencia(a, exata);
  expect(daOcorrencia.status).toBe(200);
  expect(daOcorrencia.corpo.data).toEqual({
    document_id: documento,
    started_at: expect.any(String),
  });
  const semPermissao = criarApi({
    ...ambiente.fontes,
    sessoes: {
      sessaoDe: async () => ({
        titular: a.titular,
        canal: "mac",
        cliente: "sintetico",
        doAplicativo: true,
        capacidades: new Set(["agenda.ler"]),
      }),
    },
  });
  const endereco = new URL("http://localhost:3000/api/v1/consultas/transcricaoDaOcorrencia");
  expect(
    (
      await semPermissao.tratar(
        new Request(endereco, {
          method: "POST",
          headers: { origin: "http://localhost:3000", "content-type": "application/json" },
          body: JSON.stringify(exata),
        }),
      )
    ).status,
  ).toBe(403);

  const lote = await ambiente.api.tratar(
    new Request("http://localhost:3000/api/v1/lote-de-consultas", {
      method: "POST",
      headers: {
        ...a.cabecalhos,
        origin: "http://localhost:3000",
        "content-type": "application/json",
      },
      body: JSON.stringify({ consultas: [{ nome: "transcricaoDaOcorrencia", params: exata }] }),
    }),
  );
  expect(lote.status).toBe(200);
  expect((await lote.json()).data[0]).toHaveProperty("error");
  expect(JSON.stringify(daOcorrencia.corpo.data)).not.toContain(exemplo.title);
  expect((await consultarOcorrencia(b, exata)).corpo.data).toEqual({
    document_id: null,
  });
  expect((await consultarOcorrencia(a, { ...exata, ocorrencia: "primeiro" })).corpo.data).toEqual({
    document_id: null,
  });
  expect(
    (await consultarOcorrencia(a, { ...exata, calendario: ambiente.novoId() })).corpo.data,
  ).toEqual({ document_id: null });
  const maisRecente = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  const conteudoNovo = { ...exemplo, startedAt: "2099-01-01T00:00:00Z" };
  await ambiente.comoAdmin(
    "INSERT INTO drive_entries (owner_id,id,name,modified_at,channel) VALUES ($1,$2,'Outra reunião',now(),'timbro')",
    [a.titular, maisRecente],
  );
  await ambiente.comoAdmin(
    "INSERT INTO drive_transcripts (owner_id,id,content,stored_size) VALUES ($1,$2,$3::jsonb,$4)",
    [
      a.titular,
      maisRecente,
      JSON.stringify(conteudoNovo),
      Buffer.byteLength(JSON.stringify(conteudoNovo)),
    ],
  );
  await ambiente.comoAdmin(
    "INSERT INTO meeting_event_links (owner_id,document_id,calendar_id,occurrence_key,occurrence_version,starts_at,ends_at,changed_at,changed_channel) SELECT owner_id,$3,calendar_id,occurrence_key,occurrence_version,starts_at,ends_at,changed_at,changed_channel FROM meeting_event_links WHERE owner_id=$1 AND document_id=$2",
    [a.titular, documento, maisRecente],
  );
  expect((await consultarOcorrencia(a, exata)).corpo.data).toEqual({
    document_id: maisRecente,
    started_at: "2099-01-01T00:00:00.000Z",
  });
  await ambiente.comoAdmin(
    "UPDATE drive_entries SET trash_id=id, deleted_at=now() WHERE owner_id=$1 AND id=$2",
    [a.titular, maisRecente],
  );
  expect((await consultarOcorrencia(a, exata)).corpo.data).toMatchObject({
    document_id: documento,
  });
  await ambiente.comoAdmin(
    "UPDATE drive_entries SET trash_id=id, deleted_at=now() WHERE owner_id=$1 AND id=$2",
    [a.titular, documento],
  );
  expect((await consultarOcorrencia(a, exata)).corpo.data).toEqual({
    document_id: null,
  });
});

it("a semana identifica a mesma ocorrência usada pelo vínculo, inclusive numa série", async () => {
  const pessoa = await ambiente.pessoa();
  const conexao = ambiente.novoId();
  const calendario = ambiente.novoId();
  const evento = ambiente.novoId();
  const serie = ambiente.novoId();
  const movido = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel) VALUES ($1,$2,'google','sintetica','Conta sintética',now(),now(),'web')",
    [pessoa.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO connection_permissions (owner_id,connection_id,permission) VALUES ($1,$2,'consultar_eventos')",
    [pessoa.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,visible,changed_at,changed_channel) VALUES ($1,$2,$3,'calendario-sintetico','Agenda sintética',true,now(),'web')",
    [pessoa.titular, calendario, conexao],
  );
  await ambiente.comoAdmin(
    `INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_at,end_at,recurrence,changed_at)
     VALUES ($1,$2,$4,'evento-sintetico','Evento sintético','2027-03-16T13:00:00Z','2027-03-16T14:00:00Z','{}',now()),
            ($1,$3,$4,'serie-sintetica','Série sintética','2027-03-16T15:00:00Z','2027-03-16T16:00:00Z',ARRAY['RRULE:FREQ=WEEKLY;COUNT=2'],now())`,
    [pessoa.titular, evento, serie, calendario],
  );
  await ambiente.comoAdmin(
    `INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_at,end_at,series_id,original_start,recurrence,changed_at)
    VALUES ($1,$2,$3,'instancia-sintetica','Série sintética','2027-03-24T18:00:00Z','2027-03-24T19:00:00Z','serie-sintetica', '{"date_time":"2027-03-23T15:00:00.000Z","time_zone":"UTC"}'::jsonb,'{}',now())`,
    [pessoa.titular, movido, calendario],
  );
  const vinculos = await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    fonteDeOcorrenciasDeTranscricao.ocorrencias(
      {
        banco,
        titular: pessoa.titular,
        fuso: fuso("America/Sao_Paulo"),
        agora: ambiente.relogio.agora(),
      },
      {
        desde: "2027-03-15T00:00:00.000Z",
        ate: "2027-03-29T00:00:00.000Z",
        calendarios: [calendario],
      },
    ),
  );
  const primeira = await pessoa.consulta("semanaDaAgenda", { date: "2027-03-16" });
  expect(primeira.status).toBe(200);
  const unico = primeira.corpo.data.occurrences.find(
    (item: { event_id?: string }) => item.event_id === evento,
  );
  expect(unico.external.sources[0]).toMatchObject({
    calendar_id: calendario,
    occurrence_key: JSON.stringify(["evento-sintetico", "unico"]),
  });
  expect(vinculos).toContainEqual(
    expect.objectContaining({ calendario, ocorrencia: unico.external.sources[0].occurrence_key }),
  );
  const proxima = await pessoa.consulta("semanaDaAgenda", { date: "2027-03-23" });
  const repetido = proxima.corpo.data.occurrences.find(
    (item: { event_id?: string }) => item.event_id === movido,
  );
  expect(repetido.external.sources[0]).toMatchObject({
    calendar_id: calendario,
    occurrence_key: JSON.stringify(["serie-sintetica", repetido.external.original]),
  });
  expect(vinculos).toContainEqual(
    expect.objectContaining({
      calendario,
      ocorrencia: repetido.external.sources[0].occurrence_key,
      inicio: "2027-03-24T18:00:00.000Z",
    }),
  );
});
