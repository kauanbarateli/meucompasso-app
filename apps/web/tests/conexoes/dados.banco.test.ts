import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { transacaoDaExclusao } from "@app/servidor/banco";
import type { Contexto } from "@app/servidor/modulo";
import { afterEach, beforeEach, expect, it } from "vitest";
import { AGENDA, type Bancada, montarBancada, type Pessoa, TAREFAS } from "./apoio.ts";

let bancada: Bancada;
beforeEach(async () => {
  bancada = await montarBancada();
});
afterEach(() => bancada?.fechar());

function naConta<T>(pessoa: Pessoa, fazer: (contexto: Contexto) => Promise<T>) {
  return bancada.ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    fazer({
      banco,
      titular: pessoa.titular,
      fuso: fuso("America/Sao_Paulo"),
      agora: bancada.ambiente.relogio.agora(),
    }),
  );
}

it("a exportação lista as conexões do titular e a exclusão requer confirmação do provedor", async () => {
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  const deA = (await bancada.conectar(a, AGENDA)).conexao;
  const acessoA = bancada.agenda.emitidas.at(-2) as string;
  const estadoDaExclusao = () =>
    bancada.ambiente.comoAdmin(
      "SELECT owner_id FROM connection_account_deletions WHERE owner_id = $1",
      [a.titular],
    );
  const deB = (await bancada.conectar(b, TAREFAS)).conexao;
  const acessoB = bancada.tarefas.emitidas.at(-2) as string;
  await bancada.abrir(a, TAREFAS);
  const { exportar, excluirDoTitular: excluir } = bancada.conexoes.modulo.dadosDaConta;
  const exportado = await naConta(a, exportar);
  expect(exportado).toMatchObject({
    conexoes: [{ id: deA, servico: AGENDA, permissoes: ["mudar", "ver"] }],
  });
  expect(JSON.stringify(exportado)).not.toContain(deB);
  for (const credencial of [...bancada.agenda.emitidas, ...bancada.tarefas.emitidas]) {
    expect(JSON.stringify(exportado)).not.toContain(credencial);
  }

  bancada.agenda.programar("revogar", "falha");
  expect(await naConta(a, bancada.conexoes.prepararExclusao)).toBe(false);
  expect(await estadoDaExclusao()).toEqual([{ owner_id: a.titular }]);
  await bancada.executor.executar();
  expect(await naConta(a, bancada.conexoes.prepararExclusao)).toBe(false);
  expect(bancada.agenda.aceita(acessoA)).toBe(true);

  bancada.ambiente.relogio.avancar(60_000);
  await bancada.executor.executar();
  expect(await naConta(a, bancada.conexoes.prepararExclusao)).toBe(true);
  expect(bancada.agenda.aceita(acessoA)).toBe(false);
  expect(bancada.tarefas.aceita(acessoB)).toBe(true);

  // Só a exclusão aberta deixa o papel dela entrar na conta.
  await bancada.ambiente.comoAdmin(
    `INSERT INTO account_erasures (owner_id, reason, started_at, retry_at)
     VALUES ($1, 'pedido', now(), now())`,
    [a.titular],
  );
  await transacaoDaExclusao(bancada.ambiente.banco, a.titular, "app_eraser", (banco) =>
    excluir({
      banco,
      titular: a.titular,
      fuso: fuso("America/Sao_Paulo"),
      agora: bancada.ambiente.relogio.agora(),
    }),
  );
  expect((await bancada.contas(a)).conectando).toEqual([]);
  expect((await bancada.contas(a)).conexoes).toEqual([]);
  expect(await estadoDaExclusao()).toEqual([]);
  expect((await bancada.contas(b)).conexoes.map((conexao) => conexao.id)).toEqual([deB]);
  expect(
    await bancada.ambiente.comoAdmin(
      "SELECT id FROM connection_private.connection_secrets WHERE owner_id = $1",
      [a.titular],
    ),
  ).toEqual([]);
});

it("consulta e publicação de conteúdo respeitam permissão, geração e revogação", async () => {
  const pessoa = await bancada.pessoa();
  const resultado = await bancada.conectar(pessoa, TAREFAS, { escopos: ["tarefas.ler"] });
  const conexao = resultado.conexao as Id;
  const conteudo = { gravacoes: 0 };
  const gravar = async () => {
    conteudo.gravacoes += 1;
  };
  const ver = { conexao, permissao: "ver" };
  const propor = { conexao, permissao: "propor" };
  const { geracaoDoConteudo, publicarConteudo } = bancada.conexoes;

  const geracao = await naConta(pessoa, (ctx) => geracaoDoConteudo(ctx, ver));
  expect(geracao).toBe(1);
  expect(await naConta(pessoa, (ctx) => geracaoDoConteudo(ctx, propor))).toBeNull();
  expect(
    await naConta(pessoa, (ctx) => publicarConteudo(ctx, { ...ver, geracao: 1 }, gravar)),
  ).toBe(true);
  const [atualizada] = (await bancada.contas(pessoa)).conexoes;
  expect(atualizada?.atualizadaEm).toBe(bancada.ambiente.relogio.agora());

  bancada.tarefas.programar("renovar", "falha");
  bancada.ambiente.relogio.avancar(59 * 60_000);
  await bancada.executor.executar();
  expect(await naConta(pessoa, (ctx) => geracaoDoConteudo(ctx, ver))).toBe(1);
  expect((await bancada.contas(pessoa)).conexoes[0]?.atualizadaEm).toBe(atualizada?.atualizadaEm);

  bancada.tarefas.perder("conta-1", "revogada");
  bancada.ambiente.relogio.avancar(60_000);
  await bancada.executor.executar();
  expect(await naConta(pessoa, (ctx) => geracaoDoConteudo(ctx, ver))).toBeNull();
  expect(
    await naConta(pessoa, (ctx) => publicarConteudo(ctx, { ...ver, geracao: 1 }, gravar)),
  ).toBe(false);

  await bancada.conectar(pessoa, TAREFAS, { reconectar: conexao, escopos: ["tarefas.ler"] });
  expect(await naConta(pessoa, (ctx) => geracaoDoConteudo(ctx, ver))).toBe(2);
  expect(
    await naConta(pessoa, (ctx) => publicarConteudo(ctx, { ...ver, geracao: 1 }, gravar)),
  ).toBe(false);
  expect(conteudo.gravacoes).toBe(1);
});
