import { criarArquivosNoServidor, finalizarRascunhoGmail } from "@app/arquivos/servidor";
import { criarConectorDeEnvioGmail } from "@app/conectores/google/envio-gmail";
import { criarEnvioGmailSimulado } from "@app/conectores/google/simulador-envio-gmail";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { criarOperacoes } from "@app/servidor/operacoes";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { textosAtuais } from "../legal/textos.ts";

let ambiente: Ambiente;
const fake = criarEnvioGmailSimulado();
const autorizacoes = new Map<string, { titular: string; acesso: string }>();
let modulos: Parameters<typeof criarExecutor>[0]["modulos"];
beforeAll(async () => {
  const conector = criarConectorDeEnvioGmail({
    transporte: fake.transporte,
    appMinimo: "0.2.0",
    async comAcesso(titular, conexao, _permissao, usar) {
      const conta = autorizacoes.get(conexao);
      if (!conta || conta.titular !== titular) return false;
      await usar(conta.acesso);
      return true;
    },
  });
  const operacoes = criarOperacoes({
    banco: { comoPessoa: (titular, trabalhar) => ambiente.banco.comoPessoa(titular, trabalhar) },
    ids: { novo: () => ambiente.novoId() },
    chave: "chave-sintetica",
    conectores: [conector],
    podeEncerrarSemEfeito: (tipo) => tipo === "gmail.enviar",
    aoConcluirManualmente: async (contexto, operacao) => {
      if (operacao.tipo === "gmail.enviar")
        await finalizarRascunhoGmail(
          contexto,
          operacao.alvo as import("@app/base/identificadores").Id,
        );
    },
    aoConcluir: async (contexto, operacao) => {
      if (operacao.tipo === "gmail.enviar")
        await finalizarRascunhoGmail(
          contexto,
          operacao.alvo as import("@app/base/identificadores").Id,
        );
    },
    relogio: async () => ambiente.relogio.agora(),
  });
  const arquivos = criarArquivosNoServidor({
    envioGmail: {
      operacoes,
      anexosDisponiveis: true,
      contaQueEnvia: async (contexto, id) =>
        autorizacoes.get(id)?.titular === contexto.titular ? "Conta sintética" : null,
    },
  });
  modulos = [arquivos, operacoes.modulo];
  ambiente = await abrirAmbiente({
    conta: contaNoServidor,
    modulos: [contaNoServidor, ...modulos],
  });
});
afterAll(() => ambiente?.fechar());
it("confirma a revisão exata e confere resposta perdida sem segunda chamada", async () => {
  const pessoa = await ambiente.pessoa();
  const outra = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  await aceitar(ambiente.banco, outra.titular, textosAtuais());
  const conexao = ambiente.novoId();
  const acesso = "acesso-sintetico";
  fake.registrar(acesso);
  autorizacoes.set(conexao, { titular: pessoa.titular, acesso });
  const draft = {
    connection: conexao,
    to: ["pessoa@exemplo.invalid"],
    cc: [],
    subject: "Assunto",
    body: "Texto confirmado",
    attachments: [],
    thread: null,
    message_id: null,
    references: [],
  };
  const criado = await pessoa.comando("criarRascunhoGmail", {
    changes: { draft: { next: draft } },
  });
  const rascunho = criado.corpo.receipt.entity_id;
  const proposta = ambiente.novoId();
  const resultado = await pessoa.comando("proporEnvioGmail", {
    entity_id: proposta,
    changes: { draft_id: { next: rascunho }, draft_version: { next: 1 } },
  });
  expect(resultado.corpo.receipt.result).toBe("applied");
  expect(fake.contagens().chamadas).toBe(0);
  const detalhe = (await pessoa.consulta("detalheDaOperacao", { id: proposta })).corpo.data;
  expect(detalhe.content.changes).toContainEqual(
    expect.objectContaining({ field: "texto", after: "Texto confirmado" }),
  );
  expect((await outra.consulta("rascunhosGmail")).corpo.data).toEqual([]);
  const editado = await pessoa.comando("editarRascunhoGmail", {
    entity_id: rascunho,
    observed_version: 1,
    changes: { draft: { seen: draft, next: { ...draft, body: "Outro texto" } } },
  });
  expect(editado.corpo.receipt.result).not.toBe("applied");
  const confirmada = await pessoa.comando("confirmarOperacao", {
    entity_id: proposta,
    observed_version: detalhe.version,
    changes: {
      status: { seen: "proposed", next: "confirmed" },
      seal: { seen: detalhe.seal, next: detalhe.seal },
      expired: { seen: false, next: false },
    },
  });
  expect(confirmada.corpo.receipt.result).toBe("applied");
  const tentativaDepois = await pessoa.comando("editarRascunhoGmail", {
    entity_id: rascunho,
    observed_version: 1,
    changes: {
      draft: {
        seen: draft,
        next: { ...draft, to: ["outro@exemplo.invalid"], body: "Mudança posterior" },
      },
    },
  });
  expect(tentativaDepois.corpo.receipt.result).not.toBe("applied");
  fake.aoEnviar((mensagem) => {
    expect(mensagem.texto).toBe("Texto confirmado");
    expect(mensagem.para).toEqual(["pessoa@exemplo.invalid"]);
  });
  fake.programar("gravou_sem_resposta");
  fake.programarConferencia(true);
  const executar = () => criarExecutor({ ...ambiente.fontes, modulos }).executar();
  await executar();
  expect((await pessoa.consulta("detalheDaOperacao", { id: proposta })).corpo.data.status).toBe(
    "uncertain",
  );
  ambiente.relogio.avancar(120_000);
  await executar();
  if (
    (await pessoa.consulta("detalheDaOperacao", { id: proposta })).corpo.data.status === "uncertain"
  ) {
    ambiente.relogio.avancar(300_000);
    await executar();
  }
  expect((await pessoa.consulta("detalheDaOperacao", { id: proposta })).corpo.data.status).toBe(
    "done",
  );
  expect(fake.contagens()).toMatchObject({ chamadas: 1, enviadas: 1 });
  expect(fake.contagens().conferencias).toBeGreaterThanOrEqual(1);
  expect((await pessoa.consulta("rascunhosGmail")).corpo.data).toEqual([]);
  const registros = await ambiente.comoAdmin(
    "SELECT row_to_json(r) AS registro FROM operation_receipts r WHERE owner_id = $1 UNION ALL SELECT row_to_json(j) AS registro FROM jobs j WHERE owner_id = $1 UNION ALL SELECT row_to_json(c) AS registro FROM change_log c WHERE owner_id = $1",
    [pessoa.titular],
  );
  expect(JSON.stringify(registros)).not.toContain("Texto confirmado");
  expect(JSON.stringify(registros)).not.toContain("pessoa@exemplo.invalid");
});

it.each([false, true])("conferência manual encerra sem reenviar; enviada=%s", async (enviada) => {
  const pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  const conexao = ambiente.novoId();
  const acesso = `acesso-${conexao}`;
  fake.registrar(acesso);
  autorizacoes.set(conexao, { titular: pessoa.titular, acesso });
  const draft = {
    connection: conexao,
    to: ["pessoa@exemplo.invalid"],
    cc: [],
    subject: "Assunto",
    body: "Texto sintético",
    attachments: [],
    thread: null,
    message_id: null,
    references: [],
  };
  const criado = await pessoa.comando("criarRascunhoGmail", {
    changes: { draft: { next: draft } },
  });
  const rascunho = criado.corpo.receipt.entity_id;
  const proposta = ambiente.novoId();
  expect(
    (
      await pessoa.comando("proporEnvioGmail", {
        entity_id: proposta,
        changes: { draft_id: { next: rascunho }, draft_version: { next: 1 } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  const visto = (await pessoa.consulta("detalheDaOperacao", { id: proposta })).corpo.data;
  await pessoa.comando("confirmarOperacao", {
    entity_id: proposta,
    observed_version: visto.version,
    changes: {
      status: { seen: "proposed", next: "confirmed" },
      seal: { seen: visto.seal, next: visto.seal },
      expired: { seen: false, next: false },
    },
  });
  const antes = fake.contagens().chamadas;
  fake.programar("nao_gravou_sem_resposta");
  const executar = () => criarExecutor({ ...ambiente.fontes, modulos }).executar();
  await executar();
  for (const minutos of [1, 5, 15, 60]) {
    ambiente.relogio.avancar(minutos * 60_000);
    await executar();
  }
  const operacao = (await pessoa.consulta("detalheDaOperacao", { id: proposta })).corpo.data;
  expect(operacao.status).toBe("manual_review");
  const feito = await pessoa.comando(enviada ? "encerrarOperacao" : "cancelarOperacao", {
    entity_id: proposta,
    observed_version: operacao.version,
    changes: { status: { seen: "manual_review", next: enviada ? "done" : "canceled" } },
  });
  expect(feito.corpo.receipt.result).toBe("applied");
  const lista = (await pessoa.consulta("rascunhosGmail")).corpo.data;
  if (enviada) expect(lista).toEqual([]);
  else
    expect(lista).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: rascunho, operacao: null })]),
    );
  await executar();
  expect(fake.contagens().chamadas).toBe(antes + 1);
});

it("o app anterior ao envio real é mandado atualizar, e nada é confirmado", async () => {
  const pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  const conexao = ambiente.novoId();
  autorizacoes.set(conexao, { titular: pessoa.titular, acesso: `acesso-${conexao}` });
  fake.registrar(`acesso-${conexao}`);
  const criado = await pessoa.comando("criarRascunhoGmail", {
    changes: {
      draft: {
        next: {
          connection: conexao,
          to: ["pessoa@exemplo.invalid"],
          cc: [],
          subject: "Assunto",
          body: "Texto sintético",
          attachments: [],
          thread: null,
          message_id: null,
          references: [],
        },
      },
    },
  });
  const proposta = ambiente.novoId();
  await pessoa.comando("proporEnvioGmail", {
    entity_id: proposta,
    changes: { draft_id: { next: criado.corpo.receipt.entity_id }, draft_version: { next: 1 } },
  });
  const ver = async () => (await pessoa.consulta("detalheDaOperacao", { id: proposta })).corpo.data;
  const confirmar = async (versao: string) => {
    const visto = await ver();
    return ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: {
          ...pessoa.cabecalhos,
          origin: ORIGEM,
          "content-type": "application/json",
          "x-app-version": versao,
          "x-app-contract": "1",
        },
        body: JSON.stringify(
          pessoa.envelope("confirmarOperacao", {
            entity_id: proposta,
            observed_version: visto.version,
            changes: {
              status: { seen: "proposed", next: "confirmed" },
              seal: { seen: visto.seal, next: visto.seal },
              expired: { seen: false, next: false },
            },
          }),
        ),
      }),
    );
  };

  const antigo = await confirmar("0.1.0");

  expect(antigo.status).toBe(426);
  expect((await antigo.json()).error.code).toBe("app_desatualizado");
  expect((await ver()).status).toBe("proposed");

  const novo = await confirmar("0.2.0");

  expect((await novo.json()).receipt.result).toBe("applied");
});
