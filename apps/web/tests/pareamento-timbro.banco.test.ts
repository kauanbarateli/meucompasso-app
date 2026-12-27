import { createHash } from "node:crypto";
import { conferirClienteNaTransacao, criarIdentidade } from "@app/servidor/identidade";
import { abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { mac } from "../../../packages/servidor/tests/aparelhos-apoio.ts";
import {
  CAPACIDADES_DOS_APLICATIVOS,
  CLIENTES_NATIVOS_DELEGADOS,
} from "../servidor/aplicativos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    conta: CONTA,
    modulos: MODULOS,
    capacidadesDosAplicativos: CAPACIDADES_DOS_APLICATIVOS,
  });
});
afterAll(() => ambiente?.fechar());

it("apresenta a conta, a autorização limitada e o que fica no aparelho", async () => {
  const pessoa = await ambiente.pessoa();
  const identidade = criarIdentidade({
    conexoes: ambiente.banco.conexoes,
    segredo: ambiente.fontes.chave,
    origem: ORIGEM,
    clientesNativosDelegados: CLIENTES_NATIVOS_DELEGADOS,
  });
  const parametros = new URLSearchParams({
    response_type: "code",
    client_id: "timbro",
    redirect_uri: "http://127.0.0.1:43000/retorno",
    scope: "openid offline_access",
    state: "estado-sintetico",
    code_challenge: createHash("sha256").update("v".repeat(64)).digest("base64url"),
    code_challenge_method: "S256",
  });
  const autorizacao = await identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/authorize?${parametros}`, {
      headers: { cookie: pessoa.cookie },
    }),
    ambiente.relogio.agora(),
  );
  const pagina = new URL(autorizacao.headers.get("location") ?? "", ORIGEM);
  const resposta = await identidade.tratarAceite(
    new Request(pagina, { headers: { cookie: pessoa.cookie } }),
  );
  const texto = await resposta.text();
  expect(resposta.status).toBe(200);
  expect(texto).toContain("Pessoa Sintética");
  expect(texto).toContain("transcrições");
  expect(texto).toContain("áudio");
  expect(texto).toContain("gravações");
  expect(texto).toContain("reuniões não confirmadas");
  expect(texto).not.toContain("Cofre");
});

async function conectar(
  pessoa: Awaited<ReturnType<typeof ambiente.pessoa>>,
  instalacao = "a".repeat(43),
) {
  const identidade = criarIdentidade({
    conexoes: ambiente.banco.conexoes,
    segredo: ambiente.fontes.chave,
    origem: ORIGEM,
    clientesNativosDelegados: CLIENTES_NATIVOS_DELEGADOS,
  });
  const parametros = new URLSearchParams({
    response_type: "code",
    client_id: "timbro",
    redirect_uri: "http://127.0.0.1:43000/retorno",
    scope: "openid offline_access",
    state: "estado-sintetico",
    code_challenge: createHash("sha256").update("v".repeat(64)).digest("base64url"),
    code_challenge_method: "S256",
  });
  const autorizacao = await identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/authorize?${parametros}`, {
      headers: { cookie: pessoa.cookie },
    }),
    ambiente.relogio.agora(),
  );
  const pagina = new URL(autorizacao.headers.get("location") ?? "", ORIGEM);
  const exibida = await identidade.tratarAceite(
    new Request(pagina, { headers: { cookie: pessoa.cookie } }),
  );
  const assinatura = (await exibida.text()).match(
    /name="permissoes_assinatura" value="([a-f0-9]+)"/,
  )?.[1];
  if (!assinatura) throw new Error("O aceite não entregou a assinatura.");
  const aceite = await identidade.tratarAceite(
    new Request(pagina, {
      method: "POST",
      headers: { cookie: pessoa.cookie, origin: ORIGEM },
      body: new URLSearchParams({ aceitar: "sim", permissoes_assinatura: assinatura }),
    }),
  );
  expect(aceite.status).toBe(303);
  const codigo = new URL(aceite.headers.get("location") ?? "").searchParams.get("code");
  if (!codigo) throw new Error("O aceite não entregou o código.");
  const resposta = await identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: "timbro",
        grant_type: "authorization_code",
        code: codigo,
        redirect_uri: "http://127.0.0.1:43000/retorno",
        code_verifier: "v".repeat(64),
        installation_id: instalacao,
        device_name: "Aparelho sintético",
        app_version: "0.1.0",
      }),
    }),
    ambiente.relogio.agora(),
  );
  expect(resposta.status).toBe(200);
  const dados = await resposta.json();
  return {
    identidade,
    acesso: String(dados.access_token),
    renovacao: String(dados.refresh_token),
    aparelho: String(dados.device_id),
  };
}

it("isola a autorização por conta e revoga o aparelho mesmo no meio do envio", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const primeira = await conectar(a);
  const segunda = await conectar(b);
  const sessaoDaPrimeira = await primeira.identidade.sessaoDe(
    new Request(`${ORIGEM}/api/v1/timbro/account`, {
      headers: { authorization: `Bearer ${primeira.acesso}` },
    }),
    ambiente.relogio.agora(),
  );
  expect(sessaoDaPrimeira?.aparelho).toBe(primeira.aparelho);
  expect(sessaoDaPrimeira?.aparelho).not.toBe(segunda.aparelho);
  const { criarApiDoTimbro } = await import("@app/reunioes/servidor");
  const exemplo = (
    await import("../../../contracts/timbro/v1/transcricao.exemplo.json", {
      with: { type: "json" },
    })
  ).default;
  const api = criarApiDoTimbro({ ...ambiente.fontes, sessoes: primeira.identidade });
  const dados = { ...exemplo, sessionId: ambiente.novoId(), publicationId: ambiente.novoId() };
  const publicacao = `${ORIGEM}/api/v1/timbro/publications/${dados.publicationId}`;
  const autorizada = await api.tratar(
    new Request(publicacao, {
      method: "PUT",
      headers: { authorization: `Bearer ${primeira.acesso}`, "content-type": "application/json" },
      body: JSON.stringify({ mode: "manual", sessionId: dados.sessionId, noticeVersion: "1" }),
    }),
  );
  expect(autorizada.status).toBe(200);
  const outraConta = await api.tratar(
    new Request(publicacao, { headers: { authorization: `Bearer ${segunda.acesso}` } }),
  );
  expect(outraConta.status).toBe(404);
  const corpo = new ReadableStream<Uint8Array>(
    {
      async pull(controle) {
        expect(
          await primeira.identidade.aparelhos.encerrar(a.titular, "timbro", primeira.aparelho),
        ).toBe(true);
        controle.enqueue(new TextEncoder().encode(JSON.stringify(dados)));
        controle.close();
      },
    },
    { highWaterMark: 0 },
  );
  const envio = await api.tratar(
    new Request(`${ORIGEM}/api/v1/timbro/transcripts/${dados.sessionId}`, {
      method: "PUT",
      headers: {
        authorization: `Bearer ${primeira.acesso}`,
        "content-type": "application/json",
        "idempotency-key": ambiente.novoId(),
      },
      body: corpo,
      duplex: "half",
    } as RequestInit),
  );
  expect(envio.status).toBe(401);
  expect(
    await ambiente.comoAdmin("SELECT id FROM drive_entries WHERE owner_id = $1", [a.titular]),
  ).toEqual([]);
  const nova = await conectar(a);
  expect(
    (
      await api.tratar(
        new Request(publicacao, { headers: { authorization: `Bearer ${primeira.acesso}` } }),
      )
    ).status,
  ).toBe(401);
  expect(
    (
      await api.tratar(
        new Request(publicacao, { headers: { authorization: `Bearer ${nova.acesso}` } }),
      )
    ).status,
  ).toBe(200);
});

it("a revalidação da publicação continua recusando o aplicativo do Mac", async () => {
  const pessoa = await ambiente.pessoa();
  const entrada = await mac(ambiente).entrar(pessoa);
  const pedido = new Request(`${ORIGEM}/api/v1/timbro/publications/${ambiente.novoId()}`, {
    headers: { authorization: `Bearer ${entrada.acesso}` },
  });
  const sessao = await ambiente.identidade.sessaoDe(pedido, ambiente.relogio.agora());
  if (!sessao) throw new Error("A sessão sintética do Mac não foi aberta.");
  const resultado = await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    conferirClienteNaTransacao(
      banco,
      pedido,
      sessao,
      "transcricoes.publicar",
      ambiente.relogio.agora(),
    ),
  );
  expect(resultado).toBe("sem_sessao");
});

it("o cliente nativo não pode pedir escopo adicional", async () => {
  const pessoa = await ambiente.pessoa();
  const identidade = criarIdentidade({
    conexoes: ambiente.banco.conexoes,
    segredo: ambiente.fontes.chave,
    origem: ORIGEM,
    clientesNativosDelegados: CLIENTES_NATIVOS_DELEGADOS,
  });
  const parametros = new URLSearchParams({
    response_type: "code",
    client_id: "timbro",
    redirect_uri: "http://127.0.0.1:43000/retorno",
    scope: "openid tarefas.escrever",
    state: "estado-sintetico",
    code_challenge: createHash("sha256").update("v".repeat(64)).digest("base64url"),
    code_challenge_method: "S256",
  });
  const resposta = await identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/authorize?${parametros}`, {
      headers: { cookie: pessoa.cookie },
    }),
    ambiente.relogio.agora(),
  );
  const destino = resposta.headers.get("location");
  expect(destino ? new URL(destino, ORIGEM).pathname : "").not.toBe("/oauth/aceite");
});

it("devolve só o resumo da conta ligada e encerra a consulta ao desligar", async () => {
  const pessoa = await ambiente.pessoa();
  const conectado = await conectar(pessoa);
  const { criarApiDoTimbro } = await import("@app/reunioes/servidor");
  const api = criarApiDoTimbro({ ...ambiente.fontes, sessoes: conectado.identidade });
  const pedir = () =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/timbro/account`, {
        headers: { authorization: `Bearer ${conectado.acesso}` },
      }),
    );
  const resposta = await pedir();
  expect(resposta.status).toBe(200);
  expect(await resposta.json()).toEqual({
    name: "Pessoa Sintética",
    email: expect.stringMatching(/^[^@]\*\*\*@\*\*\*$/),
    lastReceivedAt: null,
    acceptedContractVersions: [1],
  });
  const publicacao = ambiente.novoId();
  await ambiente.comoAdmin(
    `INSERT INTO meeting_publications (owner_id, id, session_id, client_id, notice_version, authorized_at)
     VALUES ($1, $2, $3, 'timbro', '1', now())`,
    [pessoa.titular, publicacao, ambiente.novoId()],
  );
  await ambiente.comoAdmin(
    `INSERT INTO meeting_delivery_keys (owner_id, client_id, id, publication_id, received_at)
     VALUES ($1, 'timbro', $2, $3, '2026-03-16T13:30:00Z')`,
    [pessoa.titular, ambiente.novoId(), publicacao],
  );
  expect(await (await pedir()).json()).toMatchObject({
    lastReceivedAt: "2026-03-16T13:30:00.000Z",
  });
  expect(
    await conectado.identidade.aparelhos.encerrar(pessoa.titular, "timbro", conectado.aparelho),
  ).toBe(true);
  expect((await pedir()).status).toBe(401);
});

it("mostra só a conexão da conta e encerra sem apagar transcrições", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const primeira = await conectar(a);
  const segunda = await conectar(b);
  const documento = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO drive_entries (owner_id, id, name, modified_at, channel) VALUES ($1, $2, 'Reunião sintética', now(), 'timbro')",
    [a.titular, documento],
  );
  await ambiente.comoAdmin(
    "INSERT INTO drive_transcripts (owner_id, id, content, stored_size) VALUES ($1, $2, '{}'::jsonb, 2)",
    [a.titular, documento],
  );
  const listaA = await a.consulta("conexoesDeTranscricao");
  expect(listaA.status).toBe(200);
  expect(listaA.corpo.data.devices).toEqual([
    expect.objectContaining({ id: primeira.aparelho, name: "Aparelho sintético" }),
  ]);
  expect(JSON.stringify(listaA.corpo)).not.toContain(segunda.aparelho);
  const recusa = await b.comando("encerrarConexaoDeTranscricao", {
    changes: { device_id: { next: primeira.aparelho } },
  });
  expect(recusa.corpo.receipt.code).toBe("nao_encontrado");
  const resultado = await a.comando("encerrarConexaoDeTranscricao", {
    changes: { device_id: { next: primeira.aparelho } },
  });
  expect(resultado.corpo.receipt.result).toBe("applied");
  const pedido = new Request(`${ORIGEM}/api/v1/timbro/account`, {
    headers: { authorization: `Bearer ${primeira.acesso}` },
  });
  expect(await primeira.identidade.sessaoDe(pedido, ambiente.relogio.agora())).toBeNull();
  expect(
    await ambiente.comoAdmin("SELECT id FROM drive_transcripts WHERE owner_id = $1", [a.titular]),
  ).toEqual([{ id: documento }]);
  expect((await b.consulta("conexoesDeTranscricao")).corpo.data.devices).toHaveLength(1);
});

it("não encerra conexão com autorização somente de leitura da conta", async () => {
  const pessoa = await ambiente.pessoa();
  const { criarApi } = await import("@app/servidor/api");
  const api = criarApi({
    ...ambiente.fontes,
    sessoes: {
      sessaoDe: async () => ({
        titular: pessoa.titular,
        canal: "mac",
        cliente: "app-mac",
        capacidades: new Set(["conta.ler"]),
        doAplicativo: true,
      }),
    },
  });
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: { authorization: "Bearer token_sintetico", "content-type": "application/json" },
      body: JSON.stringify(
        pessoa.envelope("encerrarConexaoDeTranscricao", {
          changes: { device_id: { next: "a".repeat(43) } },
        }),
      ),
    }),
  );
  expect(resposta.status).toBe(403);
  expect(await resposta.json()).toMatchObject({ error: { code: "sem_permissao" } });
});

it("mostra acesso vencido após trinta dias sem contato", async () => {
  const pessoa = await ambiente.pessoa();
  const conectado = await conectar(pessoa);
  await ambiente.comoAdmin(
    `UPDATE identity.device SET last_contact_at = $3::timestamptz - interval '31 days'
     WHERE owner_id = $1 AND client_id = 'timbro' AND id = $2`,
    [pessoa.titular, conectado.aparelho, ambiente.relogio.agora()],
  );
  const lista = await pessoa.consulta("conexoesDeTranscricao");
  expect(lista.status).toBe(200);
  expect(lista.corpo.data.devices).toEqual([
    expect.objectContaining({ id: conectado.aparelho, access_expired: true }),
  ]);
});

it("autoriza só a ocorrência e o aparelho da regra ativa e confere novamente ao gravar", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const primeiro = await conectar(a);
  const outroAparelho = await conectar(a, "b".repeat(43));
  const outraConta = await conectar(b);
  const conexao = ambiente.novoId();
  const calendario = ambiente.novoId();
  const regra = ambiente.novoId();
  const agora = Date.parse(ambiente.relogio.agora());
  const inicio = new Date(agora - 60_000).toISOString();
  const fim = new Date(agora + 60_000).toISOString();
  await ambiente.comoAdmin(
    "INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel) VALUES ($1,$2,'google','sintetica','Sintética',now(),now(),'web')",
    [a.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,visible,changed_at,changed_channel) VALUES ($1,$2,$3,'calendario','Trabalho',false,now(),'web')",
    [a.titular, calendario, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO meeting_calendar_rules (owner_id,id,calendar_id,enabled,changed_at) VALUES ($1,$2,$3,true,now())",
    [a.titular, regra, calendario],
  );
  let versao = "versao-1";
  const { criarApiDoTimbro } = await import("@app/reunioes/servidor");
  const api = criarApiDoTimbro(
    { ...ambiente.fontes, sessoes: primeiro.identidade },
    {
      fonteDeOcorrencias: {
        calendarios: async () => [{ id: calendario, nome: "Trabalho" }],
        ocorrencias: async (_contexto, intervalo) =>
          intervalo.calendarios.includes(calendario)
            ? [
                {
                  calendario,
                  ocorrencia: "original",
                  versao: "versao-1",
                  titulo: "Reunião sintética",
                  inicio,
                  fim,
                },
              ]
            : [],
        ocorrencia: async (_contexto, alvo) => ({ existe: alvo.ocorrencia === "original", versao }),
      },
    },
  );
  const chamar = (
    token: string,
    caminho: string,
    metodo = "GET",
    corpo?: unknown,
    chave?: string,
  ) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/timbro/${caminho}`, {
        method: metodo,
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          ...(chave ? { "idempotency-key": chave } : {}),
        },
        ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
      }),
    );
  const listaB = await chamar(outraConta.acesso, "occurrences");
  expect((await listaB.json()).occurrences).toEqual([]);
  const lista = await chamar(primeiro.acesso, "occurrences");
  expect(lista.status).toBe(200);
  const dados = await lista.json();
  expect(dados.occurrences).toHaveLength(1);
  const referencia = dados.occurrences[0].occurrenceRef as string;
  const publicacao = ambiente.novoId();
  const sessao = ambiente.novoId();
  const autorizacao = {
    sessionId: sessao,
    noticeVersion: "1",
    mode: "calendar",
    ruleId: regra,
    ruleVersion: 1,
    occurrenceRef: referencia,
  };
  expect(
    (await chamar(outraConta.acesso, `publications/${publicacao}`, "PUT", autorizacao)).status,
  ).toBe(403);
  expect(
    (await chamar(outroAparelho.acesso, `publications/${publicacao}`, "PUT", autorizacao)).status,
  ).toBe(403);
  expect(
    (
      await chamar(primeiro.acesso, `publications/${publicacao}`, "PUT", {
        ...autorizacao,
        ruleVersion: 2,
      })
    ).status,
  ).toBe(403);
  await ambiente.comoAdmin(
    "UPDATE meeting_occurrence_refs SET occurrence_key='outra' WHERE owner_id=$1 AND id=$2",
    [a.titular, referencia],
  );
  expect(
    (await chamar(primeiro.acesso, `publications/${publicacao}`, "PUT", autorizacao)).status,
  ).toBe(403);
  await ambiente.comoAdmin(
    "UPDATE meeting_occurrence_refs SET occurrence_key='original' WHERE owner_id=$1 AND id=$2",
    [a.titular, referencia],
  );
  versao = "versao-2";
  expect(
    (await chamar(primeiro.acesso, `publications/${publicacao}`, "PUT", autorizacao)).status,
  ).toBe(403);
  versao = "versao-1";
  expect(
    (await chamar(primeiro.acesso, `publications/${publicacao}`, "PUT", autorizacao)).status,
  ).toBe(200);
  await ambiente.comoAdmin(
    "UPDATE meeting_calendar_rules SET enabled=false, version=version+1 WHERE owner_id=$1 AND id=$2",
    [a.titular, regra],
  );
  const exemplo = (
    await import("../../../contracts/timbro/v1/transcricao.exemplo.json", {
      with: { type: "json" },
    })
  ).default;
  const corpo = { ...exemplo, sessionId: sessao, publicationId: publicacao };
  expect(
    (await chamar(primeiro.acesso, `transcripts/${sessao}`, "PUT", corpo, ambiente.novoId()))
      .status,
  ).toBe(403);
  expect(
    await ambiente.comoAdmin("SELECT id FROM drive_transcripts WHERE owner_id=$1", [a.titular]),
  ).toEqual([]);

  await ambiente.comoAdmin(
    "UPDATE meeting_calendar_rules SET enabled=true, version=version+1 WHERE owner_id=$1 AND id=$2",
    [a.titular, regra],
  );
  const novaLista = await chamar(primeiro.acesso, "occurrences");
  const novaReferencia = (await novaLista.json()).occurrences[0];
  expect(novaReferencia.ruleVersion).toBe(3);
  const novaPublicacao = ambiente.novoId();
  const novaSessao = ambiente.novoId();
  const novaAutorizacao = {
    ...autorizacao,
    sessionId: novaSessao,
    ruleVersion: 3,
    occurrenceRef: novaReferencia.occurrenceRef,
  };
  expect(
    (await chamar(primeiro.acesso, `publications/${novaPublicacao}`, "PUT", novaAutorizacao))
      .status,
  ).toBe(200);
  expect(
    (
      await chamar(
        primeiro.acesso,
        `transcripts/${novaSessao}`,
        "PUT",
        { ...exemplo, sessionId: novaSessao, publicationId: novaPublicacao },
        ambiente.novoId(),
      )
    ).status,
  ).toBe(200);
  expect(
    await ambiente.comoAdmin("SELECT id FROM drive_transcripts WHERE owner_id=$1", [a.titular]),
  ).toHaveLength(1);
  // A revisão por calendário também respeita o emissor e só troca com confirmação.
  const listaOutroAparelho = await chamar(outroAparelho.acesso, "occurrences");
  const referenciaOutro = (await listaOutroAparelho.json()).occurrences[0];
  const revisaoId = ambiente.novoId();
  const revisao = {
    ...novaAutorizacao,
    occurrenceRef: referenciaOutro.occurrenceRef,
    revision: 2,
  };
  const recusada = await chamar(outroAparelho.acesso, `publications/${revisaoId}`, "PUT", revisao);
  expect(recusada.status).toBe(409);
  expect(await recusada.json()).toMatchObject({ code: "outro_emissor" });
  expect(
    (
      await chamar(outroAparelho.acesso, `publications/${revisaoId}`, "PUT", {
        ...revisao,
        takeOver: true,
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await chamar(
        outroAparelho.acesso,
        `transcripts/${novaSessao}`,
        "PUT",
        {
          ...exemplo,
          sessionId: novaSessao,
          publicationId: revisaoId,
          revision: 2,
        },
        ambiente.novoId(),
      )
    ).status,
  ).toBe(200);
  expect(
    await ambiente.comoAdmin("SELECT id FROM drive_transcripts WHERE owner_id=$1", [a.titular]),
  ).toHaveLength(1);
  const expiradaLista = await chamar(primeiro.acesso, "occurrences");
  const expirada = (await expiradaLista.json()).occurrences[0];
  await ambiente.comoAdmin(
    "UPDATE meeting_occurrence_refs SET expires_at=$3::timestamptz - interval '1 second' WHERE owner_id=$1 AND id=$2",
    [a.titular, expirada.occurrenceRef, ambiente.relogio.agora()],
  );
  const vencida = {
    ...autorizacao,
    sessionId: ambiente.novoId(),
    ruleVersion: 3,
    occurrenceRef: expirada.occurrenceRef,
  };
  expect(
    (await chamar(primeiro.acesso, `publications/${ambiente.novoId()}`, "PUT", vencida)).status,
  ).toBe(403);
});

it("desconectar pelo acesso encerra só a própria ligação e preserva transcrições", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const primeira = await conectar(a, "a".repeat(43));
  const outra = await conectar(a, "b".repeat(43));
  const deB = await conectar(b, "a".repeat(43));
  const macDaConta = await mac(ambiente).entrar(a);
  const documento = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO drive_entries (owner_id, id, name, modified_at, channel) VALUES ($1, $2, 'Reunião sintética', now(), 'timbro')",
    [a.titular, documento],
  );
  await ambiente.comoAdmin(
    "INSERT INTO drive_transcripts (owner_id, id, content, stored_size) VALUES ($1, $2, '{}'::jsonb, 2)",
    [a.titular, documento],
  );
  const encerrar = () =>
    primeira.identidade.tratarAutorizacao(
      new Request(`${ORIGEM}/oauth/aparelho/encerrar`, {
        method: "POST",
        headers: { authorization: `Bearer ${primeira.acesso}` },
      }),
      ambiente.relogio.agora(),
    );
  expect((await encerrar()).status).toBe(204);
  expect((await encerrar()).status).toBe(204);
  const { criarApiDoTimbro } = await import("@app/reunioes/servidor");
  const api = criarApiDoTimbro({ ...ambiente.fontes, sessoes: primeira.identidade });
  const enviar = await api.tratar(
    new Request(`${ORIGEM}/api/v1/timbro/transcripts/${ambiente.novoId()}`, {
      method: "PUT",
      headers: {
        authorization: `Bearer ${primeira.acesso}`,
        "content-type": "application/json",
        "idempotency-key": ambiente.novoId(),
      },
      body: "{}",
    }),
  );
  expect(enviar.status).toBe(401);
  const renovacao = await primeira.identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: "timbro",
        grant_type: "refresh_token",
        refresh_token: primeira.renovacao,
      }),
    }),
    ambiente.relogio.agora(),
  );
  expect(renovacao.status).toBe(400);
  for (const acesso of [outra.acesso, deB.acesso]) {
    const pedido = new Request(`${ORIGEM}/api/v1/timbro/account`, {
      headers: { authorization: `Bearer ${acesso}` },
    });
    expect(await primeira.identidade.sessaoDe(pedido, ambiente.relogio.agora())).not.toBeNull();
  }
  expect(
    await primeira.identidade.sessaoDe(
      new Request(ORIGEM, { headers: { authorization: `Bearer ${macDaConta.acesso}` } }),
      ambiente.relogio.agora(),
    ),
  ).not.toBeNull();
  expect(
    await primeira.identidade.sessaoDe(
      new Request(ORIGEM, { headers: { cookie: a.cookie } }),
      ambiente.relogio.agora(),
    ),
  ).not.toBeNull();
  expect(
    await ambiente.comoAdmin("SELECT id FROM drive_transcripts WHERE owner_id = $1 AND id = $2", [
      a.titular,
      documento,
    ]),
  ).toHaveLength(1);
});

it("acesso vencido não encerra a ligação", async () => {
  const pessoa = await ambiente.pessoa();
  const ligado = await conectar(pessoa);
  await ambiente.comoAdmin(
    'UPDATE identity."oauthAccessToken" SET "expiresAt" = $2 WHERE token = $1',
    [createHash("sha256").update(ligado.acesso).digest("base64url"), "2000-01-01T00:00:00Z"],
  );
  const resposta = await ligado.identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/aparelho/encerrar`, {
      method: "POST",
      headers: { authorization: `Bearer ${ligado.acesso}` },
    }),
    ambiente.relogio.agora(),
  );
  expect(resposta.status).toBe(401);
  const dispositivos = await ambiente.comoAdmin<{ ended_at: Date | null }>(
    "SELECT ended_at FROM identity.device WHERE owner_id = $1 AND client_id = 'timbro' AND id = $2",
    [pessoa.titular, ligado.aparelho],
  );
  expect(dispositivos).toEqual([{ ended_at: null }]);
});

it("outro Mac da mesma conta só publica a revisão depois de assumir o envio", async () => {
  const pessoa = await ambiente.pessoa();
  const primeiro = await conectar(pessoa, "c".repeat(43));
  const segundo = await conectar(pessoa, "d".repeat(43));
  const { criarApiDoTimbro } = await import("@app/reunioes/servidor");
  const exemplo = (
    await import("../../../contracts/timbro/v1/transcricao.exemplo.json", {
      with: { type: "json" },
    })
  ).default;
  const api = criarApiDoTimbro({ ...ambiente.fontes, sessoes: primeiro.identidade });
  const sessionId = ambiente.novoId();

  const autorizar = async (acesso: string, revision: number, takeOver?: boolean) => {
    const publicationId = ambiente.novoId();
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/timbro/publications/${publicationId}`, {
        method: "PUT",
        headers: { authorization: `Bearer ${acesso}`, "content-type": "application/json" },
        body: JSON.stringify({
          mode: "manual",
          sessionId,
          noticeVersion: "1",
          revision,
          ...(takeOver !== undefined && { takeOver }),
        }),
      }),
    );
    return { publicationId, status: resposta.status, corpo: await resposta.json() };
  };
  const enviarTexto = (acesso: string, publicationId: string, revision: number) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/timbro/transcripts/${sessionId}`, {
        method: "PUT",
        headers: {
          authorization: `Bearer ${acesso}`,
          "content-type": "application/json",
          "idempotency-key": ambiente.novoId(),
        },
        body: JSON.stringify({ ...exemplo, sessionId, publicationId, revision }),
      }),
    );

  const original = await autorizar(primeiro.acesso, 1);
  expect((await enviarTexto(primeiro.acesso, original.publicationId, 1)).status).toBe(200);
  expect(await autorizar(segundo.acesso, 2)).toMatchObject({
    status: 409,
    corpo: { code: "outro_emissor" },
  });
  const assumida = await autorizar(segundo.acesso, 2, true);
  expect(assumida.status).toBe(200);
  // A autorização é do Mac que a pediu: o outro não envia o texto por ela.
  expect((await enviarTexto(primeiro.acesso, assumida.publicationId, 2)).status).toBe(404);
  expect((await enviarTexto(segundo.acesso, assumida.publicationId, 2)).status).toBe(200);
});
