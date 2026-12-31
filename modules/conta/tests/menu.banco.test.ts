import type { Id } from "@app/base/identificadores";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  type Ambiente,
  abrirAmbiente,
  apagarLinhaDaConta,
  type Pessoa,
} from "../../../packages/testes/ambiente.ts";
import {
  destinosDoMenu,
  formatosDoMenu,
  gruposDoMenu,
  PREFERENCIA_INICIAL_DO_MENU,
} from "../dominio.ts";
import { contaNoServidor } from "../servidor.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: [contaNoServidor], conta: contaNoServidor });
});
afterAll(() => ambiente?.fechar());

const menuDe = async (pessoa: Pessoa) => (await pessoa.consulta("preferenciaDoMenu")).corpo.data;

const padraoDe = (pessoa: Pessoa) => ({
  id: pessoa.titular,
  version: 1,
  ...PREFERENCIA_INICIAL_DO_MENU,
});

/** Muda dizendo o que a tela viu na versão dada. */
function mudanca(
  pessoa: Pessoa,
  versao: number,
  changes: Record<string, { seen: unknown; next: unknown }>,
) {
  return { entity_id: pessoa.titular, observed_version: versao, changes };
}

const mudar = (
  pessoa: Pessoa,
  versao: number,
  changes: Record<string, { seen: unknown; next: unknown }>,
) => pessoa.comando("mudarPreferenciaDoMenu", mudanca(pessoa, versao, changes));

const gravados = (titular: Id) =>
  ambiente.comoAdmin("SELECT owner_id FROM menu_preferences WHERE owner_id = $1", [titular]);

const atalhosIniciais = PREFERENCIA_INICIAL_DO_MENU.menu_shortcuts;

it("sem escolha vale a Cápsula; a escolha grava com recibo e não vaza entre contas", async () => {
  const [a, b] = [await ambiente.pessoa(), await ambiente.pessoa()];
  expect(await menuDe(a)).toEqual(padraoDe(a));
  expect(await gravados(a.titular)).toEqual([]);
  const pedido = a.envelope(
    "mudarPreferenciaDoMenu",
    mudanca(a, 1, {
      format: { seen: "capsula", next: "indice" },
      menu_shortcuts: { seen: atalhosIniciais, next: ["cofre", "painel"] },
      collapsed_groups: { seen: [], next: ["pessoal"] },
      summaries: { seen: true, next: false },
    }),
  );
  // O reenvio da mesma operação devolve o mesmo recibo, sem gravar de novo.
  for (const resposta of [await a.enviar(pedido), await a.enviar(pedido)]) {
    expect(resposta.corpo.receipt).toMatchObject({ result: "applied", version: 2 });
  }
  const escolhido = {
    id: a.titular,
    version: 2,
    format: "indice",
    menu_shortcuts: ["cofre", "painel"],
    collapsed_groups: ["pessoal"],
    summaries: false,
  };
  expect(await menuDe(a)).toEqual(escolhido);
  expect(await menuDe(b)).toEqual(padraoDe(b));
  const alheia = await b.comando(
    "mudarPreferenciaDoMenu",
    mudanca(a, 2, { format: { seen: "indice", next: "borda" } }),
  );
  expect(alheia.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  expect(await menuDe(a)).toEqual(escolhido);
});

it("trocar o tema e trocar o menu não disputam a mesma versão", async () => {
  const a = await ambiente.pessoa();
  const tema = await a.comando("mudarAparencia", {
    entity_id: a.titular,
    observed_version: 1,
    changes: { theme: { seen: "sistema", next: "grafite" } },
  });
  const menu = await mudar(a, 1, { format: { seen: "capsula", next: "veleiro" } });
  expect(tema.corpo.receipt).toMatchObject({ result: "applied", version: 2 });
  expect(menu.corpo.receipt).toMatchObject({ result: "applied", version: 2 });
  expect((await a.consulta("minhaConta")).corpo.data.aparencia).toMatchObject({
    theme: "grafite",
    version: 2,
  });
  expect(await menuDe(a)).toMatchObject({ format: "veleiro", version: 2 });
});

it("dois aparelhos: o mesmo campo entra em conflito, outro campo grava", async () => {
  const a = await ambiente.pessoa();
  const primeiro = await mudar(a, 1, { format: { seen: "capsula", next: "veleiro" } });
  expect(primeiro.corpo.receipt.result).toBe("applied");
  const atrasado = await mudar(a, 1, { format: { seen: "capsula", next: "borda" } });
  expect(atrasado.corpo.receipt).toMatchObject({
    result: "conflict",
    version: 2,
    conflicts: [{ field: "format", current: "veleiro" }],
  });
  const outroCampo = await mudar(a, 1, { summaries: { seen: true, next: false } });
  expect(outroCampo.corpo.receipt).toMatchObject({ result: "applied", version: 3 });
  expect(await menuDe(a)).toMatchObject({ format: "veleiro", summaries: false });
});

it.each<[string, Record<string, { seen: unknown; next: unknown }>]>([
  ["um formato desconhecido", { format: { seen: "capsula", next: "grade" } }],
  ["um atalho repetido", { menu_shortcuts: { seen: atalhosIniciais, next: ["cofre", "cofre"] } }],
  ["seis atalhos", { menu_shortcuts: { seen: atalhosIniciais, next: destinosDoMenu.slice(0, 6) } }],
  ["um destino que não existe", { menu_shortcuts: { seen: atalhosIniciais, next: ["arquivos"] } }],
  ["um grupo repetido", { collapsed_groups: { seen: [], next: ["pessoal", "pessoal"] } }],
  ["um campo que não é do menu", { theme: { seen: "sistema", next: "claro" } }],
])("recusa %s sem gravar", async (_, changes) => {
  const a = await ambiente.pessoa();
  const resposta = await mudar(a, 1, changes);
  expect(resposta.corpo.receipt).toMatchObject({ result: "rejected", code: "invalido" });
  expect(await gravados(a.titular)).toEqual([]);
});

// As listas do domínio e as regras da tabela são escritas em dois lugares: aqui se encontram.
it("o banco aceita todos os códigos das listas", async () => {
  const a = await ambiente.pessoa();
  const mudancas: [string, unknown][] = [
    ...[0, 5, 10].map((de): [string, unknown] => [
      "menu_shortcuts",
      destinosDoMenu.slice(de, de + 5),
    ]),
    ["collapsed_groups", gruposDoMenu],
    ...formatosDoMenu.map((formato): [string, unknown] => ["format", formato]),
  ];
  for (const [campo, next] of mudancas) {
    const visto = await menuDe(a);
    const resposta = await mudar(a, visto.version, { [campo]: { seen: visto[campo], next } });
    expect(resposta.corpo.receipt.result, `${campo}: ${next}`).toBe("applied");
  }
});

it("a exportação traz só o menu da conta e a exclusão o remove", async () => {
  const [a, b] = [await ambiente.pessoa(), await ambiente.pessoa()];
  const exportar = () =>
    ambiente.banco.comoPessoa(a.titular, (banco) =>
      contaNoServidor.dadosDaConta.exportar({ banco, titular: a.titular } as never),
    );
  expect(await exportar()).toMatchObject({ menu: null });
  for (const [pessoa, formato] of [
    [a, "indice"],
    [b, "borda"],
  ] as const) {
    const resposta = await mudar(pessoa, 1, { format: { seen: "capsula", next: formato } });
    expect(resposta.corpo.receipt.result).toBe("applied");
  }
  expect((await exportar()).menu).toEqual({
    format: "indice",
    menu_shortcuts: "painel, tarefas, agenda, projetos, habitos",
    collapsed_groups: "",
    summaries: true,
  });
  // A exclusão completa limpa os dados comuns antes de apagar a conta.
  for (const tabela of [
    "jobs",
    "operation_receipts",
    "change_log",
    "used_identifiers",
    "change_counters",
  ]) {
    await ambiente.comoAdmin(`DELETE FROM ${tabela} WHERE owner_id = $1`, [a.titular]);
  }
  await ambiente.banco.comoPessoa(a.titular, (banco) =>
    contaNoServidor.dadosDaConta.excluirDoTitular({ banco, titular: a.titular } as never),
  );
  await apagarLinhaDaConta(ambiente.banco, a.titular);
  expect(await gravados(a.titular)).toEqual([]);
  expect(await menuDe(b)).toMatchObject({ format: "borda" });
});
