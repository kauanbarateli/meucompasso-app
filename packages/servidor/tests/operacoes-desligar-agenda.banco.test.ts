import { afterAll, beforeAll, expect, it } from "vitest";
import {
  encerrarOperacoesDaConexao,
  type MudancaDeOperacao,
  omitirNomesDaConexao,
} from "../operacoes.ts";
import {
  abrirOperacoes,
  type Cena,
  CONTEUDO,
  confirmar,
  detalhe,
  propor,
} from "./operacoes-apoio.ts";

let cena: Cena;
beforeAll(async () => {
  cena = await abrirOperacoes();
});
afterAll(() => cena?.ambiente.fechar());

it("limpa somente os tipos e a conta desligados, avisa quem propôs e não atribui efeito ao envio em voo", async () => {
  const a = await cena.ambiente.pessoa();
  const b = await cena.ambiente.pessoa();
  const conexao = cena.ambiente.novoId();
  const conteudo = {
    ...CONTEUDO,
    title: "Título secreto sintético",
    account: "Conta sintética",
    destination: "Agenda sintética",
    target: "destino-sintetico",
    changes: [
      { field: "description", before: "hmac-sintetico", after: "Descrição nova sintética" },
    ],
  };
  const nova = () => propor(cena, a, { conta: conexao, tipo: "agenda.editar", conteudo });
  const proposta = await nova();
  const confirmada = await nova();
  const emVoo = await nova();
  const outroTipo = await propor(cena, a, { conta: conexao, tipo: "gmail.enviar", conteudo });
  const outraPessoa = await propor(cena, b, { conta: conexao, tipo: "agenda.editar", conteudo });
  await confirmar(a, confirmada);
  await confirmar(a, emVoo);
  await cena.ambiente.comoAdmin(
    "UPDATE external_operations SET status='executing', called_at=now(), effect_until=now()+interval '1 minute' WHERE owner_id=$1 AND id=$2",
    [a.titular, emVoo],
  );
  const avisos: MudancaDeOperacao[] = [];
  await cena.ambiente.banco.comoPessoa(a.titular, (banco) =>
    encerrarOperacoesDaConexao(
      { banco, titular: a.titular, agora: cena.ambiente.relogio.agora() },
      conexao,
      {
        tipos: ["agenda.editar"],
        avisar: async (_contexto, mudanca) => {
          avisos.push(mudanca);
        },
      },
    ),
  );
  expect(await detalhe(a, proposta)).toMatchObject({ status: "canceled", content: null });
  expect(await detalhe(a, confirmada)).toMatchObject({ status: "canceled", content: null });
  const duvida = await detalhe(a, emVoo);
  expect(duvida).toMatchObject({ status: "manual_review", reason: "account_disconnected" });
  for (const texto of [
    "Título secreto sintético",
    "Conta sintética",
    "Agenda sintética",
    "destino-sintetico",
    "Descrição nova sintética",
  ])
    expect(JSON.stringify(duvida)).not.toContain(texto);
  expect(await detalhe(a, outroTipo)).toMatchObject({ status: "proposed", content: conteudo });
  expect(await detalhe(b, outraPessoa)).toMatchObject({ status: "proposed", content: conteudo });
  expect(avisos).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: proposta, situacao: "canceled", contaDesligada: true }),
      expect.objectContaining({ id: confirmada, situacao: "canceled", contaDesligada: true }),
      expect.objectContaining({ id: emVoo, situacao: "manual_review" }),
    ]),
  );
  const encerrada = await a.comando("encerrarOperacao", {
    entity_id: emVoo,
    observed_version: duvida.version,
    changes: { status: { seen: "manual_review", next: "done" } },
  });
  expect(encerrada.corpo.receipt.result).toBe("applied");
});

it("a resposta que chega depois do desligamento não restaura o conteúdo", async () => {
  const pessoa = await cena.ambiente.pessoa();
  const conexao = cena.ambiente.novoId();
  const conteudo = {
    ...CONTEUDO,
    title: "Título em voo",
    changes: [{ field: "description", before: "hmac", after: "Texto em voo" }],
  };
  const id = await propor(cena, pessoa, { conta: conexao, tipo: "agenda.editar", conteudo });
  await confirmar(pessoa, id);
  let liberar = () => {};
  const bloqueio = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  cena.simulador.programar({ esperar: bloqueio });
  const rodando = cena.executar();
  for (let tentativa = 0; tentativa < 100 && cena.simulador.chamadas.length === 0; tentativa++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  expect(cena.simulador.chamadas.length).toBeGreaterThan(0);
  await cena.ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    encerrarOperacoesDaConexao(
      { banco, titular: pessoa.titular, agora: cena.ambiente.relogio.agora() },
      conexao,
      { tipos: ["agenda.editar"] },
    ),
  );
  liberar();
  await rodando;
  const lida = await detalhe(pessoa, id);
  expect(lida).toMatchObject({ status: "manual_review", reason: "account_disconnected" });
  expect(JSON.stringify(lida)).not.toContain("Título em voo");
  expect(JSON.stringify(lida)).not.toContain("Texto em voo");
});

it("ao desligar o ClickUp retira nomes da alteração confirmada e em dúvida", async () => {
  const pessoa = await cena.ambiente.pessoa();
  const outra = await cena.ambiente.pessoa();
  const conexao = cena.ambiente.novoId();
  const conteudo = {
    ...CONTEUDO,
    changes: [
      { field: "avisados", before: "Nomes anteriores sintéticos", after: "Nomes novos sintéticos" },
      { field: "title", before: "Antes", after: "Depois" },
    ],
  };
  const nova = (dona: typeof pessoa) =>
    propor(cena, dona, { conta: conexao, provedor: "clickup", tipo: "tarefa.alterar", conteudo });
  const confirmada = await nova(pessoa);
  const duvida = await nova(pessoa);
  const alheia = await nova(outra);
  await confirmar(pessoa, confirmada);
  await confirmar(pessoa, duvida);
  await cena.ambiente.comoAdmin(
    "UPDATE external_operations SET status='executing', called_at=now(), effect_until=now() WHERE id=$1",
    [duvida],
  );
  await cena.ambiente.comoAdmin(
    "UPDATE external_operations SET status='uncertain', uncertain_at=now(), next_check_at=now() WHERE id=$1",
    [duvida],
  );
  await cena.ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    omitirNomesDaConexao({ banco, titular: pessoa.titular }, conexao),
  );
  for (const [id, status] of [
    [confirmada, "confirmed"],
    [duvida, "uncertain"],
  ] as const) {
    const linhas = await cena.ambiente.comoAdmin<{ status: string; content: unknown }>(
      "SELECT status, content FROM external_operations WHERE owner_id=$1 AND id=$2",
      [pessoa.titular, id],
    );
    expect(linhas[0]?.status).toBe(status);
    const texto = JSON.stringify(linhas[0]?.content);
    expect(texto).not.toContain("Nomes anteriores sintéticos");
    expect(texto).not.toContain("Nomes novos sintéticos");
    expect(texto).toContain("Depois");
  }
  expect(await detalhe(outra, alheia)).toMatchObject({ status: "proposed", content: conteudo });
});
