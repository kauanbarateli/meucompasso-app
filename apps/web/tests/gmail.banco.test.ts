import { criarArquivosNoServidor } from "@app/arquivos/servidor";
import type { Id } from "@app/base/identificadores";
import { criarGmailSimulado } from "@app/conectores/google/simulador-gmail";
import { conexoesParaIa, criarConexoes } from "@app/conexoes/servidor";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import type { Contexto, Ler } from "@app/servidor/modulo";
import { criarSegredos } from "@app/servidor/segredos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";

let ambiente: Ambiente;
let conexoes: ReturnType<typeof criarConexoes>;
const simulado = criarGmailSimulado();
const tokens = new Map<Id, string>();
const contas = async (contexto: Contexto) =>
  (await conexoesParaIa(contexto))
    .filter((c) => c.servico === "google")
    .map((c) => ({ id: c.id, nome: c.rotulo }));
const modulo = criarArquivosNoServidor({
  gmail: {
    habilitado: true,
    contas,
    transporte: simulado.transporte,
    geracaoDoConteudo: (contexto, alvo) => conexoes.geracaoDoConteudo(contexto, alvo),
    async comAcessoDoConector(ler: Ler, alvo, usar) {
      const geracao = await ler((contexto) => conexoes.geracaoDoConteudo(contexto, alvo));
      const token = tokens.get(alvo.conexao);
      if (geracao === null || !token) return false;
      await usar(token, geracao);
      return true;
    },
  },
});
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: [contaNoServidor, modulo], conta: contaNoServidor });
  conexoes = criarConexoes({
    banco: ambiente.banco,
    conta: contaNoServidor,
    provedores: [],
    segredos: criarSegredos(null),
    relogio: ambiente.relogio,
    ids: { novo: () => ambiente.novoId() },
    retorno: () => "https://exemplo.invalid/retorno",
    registrar: () => {},
  });
});
afterAll(() => ambiente?.fechar());
async function pessoa() {
  const p = await ambiente.pessoa();
  await aceitar(ambiente.banco, p.titular, { privacidade: 1, termos: 1 });
  return p;
}
async function conectar(p: Pessoa, nome: string) {
  const id = ambiente.novoId();
  const token = `token-${id}`;
  tokens.set(id, token);
  await ambiente.comoAdmin(
    "INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel) VALUES ($1,$2,'google',$3,$4,$5,$5,'web')",
    [p.titular, id, id, nome, ambiente.relogio.agora()],
  );
  await ambiente.comoAdmin(
    "INSERT INTO connection_permissions (owner_id,connection_id,permission) VALUES ($1,$2,'consultar_gmail'),($1,$2,'consultar_eventos')",
    [p.titular, id],
  );
  simulado.registrar(token, [
    {
      id: "mensagem-sintetica",
      assunto: "ASSUNTO_PRIVADO_SINTETICO",
      remetente: "REMETENTE_PRIVADO_SINTETICO",
      data: "2026-12-01",
      texto: "CORPO_PRIVADO_SINTETICO <img src=x onerror=alert(1)>",
      html: null,
      anexos: [
        { id: "anexo", nome: "plano.pdf", tipo: "application/pdf", tamanho: 10, linkDoDrive: null },
      ],
    },
  ]);
  return { id, token };
}
async function pedir(p: Pessoa, nome: string, corpo: unknown) {
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/${nome}`, {
      method: "POST",
      headers: { ...p.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(corpo),
    }),
  );
  return { status: resposta.status, corpo: await resposta.json() };
}
it("pesquisa por conta, isola erro e nunca grava o conteúdo ou termo", async () => {
  const a = await pessoa();
  const b = await pessoa();
  const primeira = await conectar(a, "Pessoal sintética");
  const segunda = await conectar(a, "Outra sintética");
  await conectar(b, "Conta B sintética");
  simulado.falhar(segunda.token);
  const lista = await pedir(a, "pesquisarGmail", { listar: "true" });
  expect(lista.corpo.data.resultados).toHaveLength(2);
  expect(lista.corpo.data.resultados.every((item: { falha: unknown }) => item.falha === null)).toBe(
    true,
  );
  const escolhida = await pedir(a, "pesquisarGmail", {
    texto: "CORPO_PRIVADO_SINTETICO",
    contas: primeira.id,
  });
  expect(escolhida.corpo.data.resultados).toHaveLength(1);
  expect(escolhida.corpo.data.resultados[0].conta).toBe(primeira.id);
  const resposta = await pedir(a, "pesquisarGmail", {
    texto: "CORPO_PRIVADO_SINTETICO",
    comAnexo: "true",
  });
  expect(resposta.status).toBe(200);
  expect(resposta.corpo.data.resultados).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        conta: primeira.id,
        nome: "Pessoal sintética",
        mensagens: [expect.objectContaining({ id: "mensagem-sintetica" })],
      }),
      expect.objectContaining({ conta: segunda.id, falha: "indisponivel" }),
    ]),
  );
  expect(resposta.corpo.data.resultados).toHaveLength(2);
  const aberta = await pedir(a, "mensagemGmail", {
    conta: primeira.id,
    mensagem: "mensagem-sintetica",
  });
  expect(aberta.corpo.data.documento).toContain("&lt;img");
  expect(aberta.corpo.data.documento).not.toContain("<img");
  expect(
    (await pedir(b, "mensagemGmail", { conta: primeira.id, mensagem: "mensagem-sintetica" }))
      .status,
  ).not.toBe(200);
  const tabelas =
    await ambiente.comoAdmin(`SELECT table_schema, table_name FROM information_schema.columns
    WHERE column_name = 'owner_id' AND table_schema IN ('public', 'connection_private')`);
  const banco: unknown[] = [];
  for (const tabela of tabelas) {
    const nome = [tabela.table_schema, tabela.table_name]
      .map((item) => `"${String(item).replaceAll('"', '""')}"`)
      .join(".");
    banco.push(
      ...(await ambiente.comoAdmin(
        `SELECT row_to_json(linha)::text AS conteudo FROM ${nome} linha WHERE owner_id=$1`,
        [a.titular],
      )),
    );
  }
  const rastros = JSON.stringify({ banco, diagnosticos: ambiente.diagnosticos });
  for (const marcador of [
    "ASSUNTO_PRIVADO_SINTETICO",
    "REMETENTE_PRIVADO_SINTETICO",
    "CORPO_PRIVADO_SINTETICO",
  ])
    expect(rastros).not.toContain(marcador);
});
it("desligar Gmail interrompe a conta e mantém a permissão da Agenda", async () => {
  const p = await pessoa();
  const conta = await conectar(p, "Conta sintética");
  await ambiente.comoAdmin(
    "UPDATE connection_permissions SET disabled_at=now() WHERE owner_id=$1 AND connection_id=$2 AND permission='consultar_gmail'",
    [p.titular, conta.id],
  );
  const resultado = await pedir(p, "pesquisarGmail", {});
  expect(resultado.corpo.data.resultados).toMatchObject([
    { conta: conta.id, mensagens: [], falha: "sem_permissao" },
  ]);
  const agenda = await ambiente.banco.comoPessoa(p.titular, (banco) =>
    conexoes.geracaoDoConteudo(
      { banco, titular: p.titular, fuso: "UTC" as never, agora: ambiente.relogio.agora() },
      { conexao: conta.id, permissao: "consultar_eventos" },
    ),
  );
  expect(agenda).not.toBeNull();
});
