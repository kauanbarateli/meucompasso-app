/** A aparência do personagem, e o postal montado do histórico que o serviço guarda. */

import type { Id } from "@app/base/identificadores";
import { contaNoServidor } from "@app/conta/servidor";
import { type Ambiente, apagarLinhaDaConta, type Pessoa } from "@app/testes/ambiente";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { respostaRotina } from "../contrato.ts";
import {
  APARENCIA_INICIAL_DO_PERSONAGEM,
  CAMISETAS,
  CORES_DE_CABELO,
  CORTES,
  montarRotina,
  OCULOS,
  TONS,
} from "../dominio.ts";
import { habitosNoServidor } from "../servidor.ts";
import { abrirHabitos, criar, desmarcar, marcar } from "./apoio.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirHabitos();
});
// O relógio das suítes parte de segunda, 16/03/2026.
let avancado = 0;
const dias = (avanco: number) => {
  avancado += avanco;
  ambiente.relogio.avancar(avanco * 86_400_000);
};
afterEach(() => dias(-avancado));
afterAll(() => ambiente?.fechar());

type Mudancas = Record<string, { seen: unknown; next: unknown }>;

const personagemDe = async (pessoa: Pessoa) =>
  (await pessoa.consulta("personagemDeHabitos")).corpo.data;

const padraoDe = (pessoa: Pessoa) => ({
  id: pessoa.titular,
  version: 1,
  ...APARENCIA_INICIAL_DO_PERSONAGEM,
});

/** Muda dizendo o que a tela viu na versão dada. */
const mudanca = (pessoa: Pessoa, versao: number, changes: Mudancas) => ({
  entity_id: pessoa.titular,
  observed_version: versao,
  changes,
});

const mudar = (pessoa: Pessoa, versao: number, changes: Mudancas) =>
  pessoa.comando("mudarPersonagemDeHabitos", mudanca(pessoa, versao, changes));

const gravados = (titular: Id) =>
  ambiente.comoAdmin("SELECT owner_id FROM habit_characters WHERE owner_id = $1", [titular]);

const rotina = async (pessoa: Pessoa) =>
  montarRotina(respostaRotina.parse((await pessoa.consulta("rotinaDeHabitos")).corpo.data));

const comoPessoa = <T>(pessoa: Pessoa, trabalho: (contexto: never) => Promise<T>) =>
  ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    trabalho({
      banco,
      titular: pessoa.titular,
      fuso: "America/Sao_Paulo",
      agora: ambiente.relogio.agora(),
    } as never),
  );

it("sem escolha vale o padrão, sem linha no banco; a escolha não vaza entre contas", async () => {
  const [a, b] = [await ambiente.pessoa(), await ambiente.pessoa()];
  expect(await personagemDe(a)).toEqual(padraoDe(a));
  expect(await gravados(a.titular)).toEqual([]);
  const pedido = a.envelope(
    "mudarPersonagemDeHabitos",
    mudanca(a, 1, {
      haircut: { seen: "ondas", next: "cachos" },
      hair_color: { seen: "preto", next: "ruivo" },
      glasses: { seen: "redondos", next: "sem" },
      tone: { seen: "tom_1", next: "tom_3" },
      shirt: { seen: "preta", next: "anil" },
      visible: { seen: true, next: false },
    }),
  );
  // O reenvio da mesma operação devolve o mesmo recibo, sem gravar de novo.
  for (const resposta of [await a.enviar(pedido), await a.enviar(pedido)]) {
    expect(resposta.corpo.receipt).toMatchObject({ result: "applied", version: 2 });
  }
  const escolha = {
    haircut: "cachos",
    hair_color: "ruivo",
    glasses: "sem",
    tone: "tom_3",
    shirt: "anil",
    visible: false,
  };
  const escolhido = { id: a.titular, version: 2, ...escolha };
  expect(await personagemDe(a)).toEqual(escolhido);
  expect(await personagemDe(b)).toEqual(padraoDe(b));
  const alheia = await b.comando(
    "mudarPersonagemDeHabitos",
    mudanca(a, 2, { shirt: { seen: "anil", next: "verde" } }),
  );
  expect(alheia.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  expect(await personagemDe(a)).toEqual(escolhido);
  // A cópia do Mac lê a mesma linha.
  expect(
    await ambiente.comoAdmin(
      "SELECT id, version, fields FROM sync_habit_characters WHERE owner_id = $1",
      [a.titular],
    ),
  ).toEqual([{ id: a.titular, version: 2, fields: escolha }]);
});

it("dois aparelhos: o mesmo campo entra em conflito, e ocultar grava sem apagar nada", async () => {
  const a = await ambiente.pessoa();
  const primeiro = await mudar(a, 1, { tone: { seen: "tom_1", next: "tom_2" } });
  expect(primeiro.corpo.receipt.result).toBe("applied");
  const atrasado = await mudar(a, 1, { tone: { seen: "tom_1", next: "tom_4" } });
  expect(atrasado.corpo.receipt).toMatchObject({
    result: "conflict",
    version: 2,
    conflicts: [{ field: "tone", current: "tom_2" }],
  });
  const oculto = await mudar(a, 1, { visible: { seen: true, next: false } });
  expect(oculto.corpo.receipt).toMatchObject({ result: "applied", version: 3 });
  expect(await personagemDe(a)).toEqual({
    ...padraoDe(a),
    version: 3,
    tone: "tom_2",
    visible: false,
  });
});

it.each<[string, Mudancas]>([
  ["um corte desconhecido", { haircut: { seen: "ondas", next: "moicano" } }],
  ["um tom fora da lista", { tone: { seen: "tom_1", next: "tom_5" } }],
  ["uma camiseta desconhecida", { shirt: { seen: "preta", next: "azul" } }],
  ["uma chave que não é sim ou não", { visible: { seen: true, next: "sim" } }],
  ["um campo que não é do personagem", { format: { seen: "capsula", next: "indice" } }],
])("recusa %s sem gravar", async (_, changes) => {
  const a = await ambiente.pessoa();
  const resposta = await mudar(a, 1, changes);
  expect(resposta.corpo.receipt).toMatchObject({ result: "rejected", code: "invalido" });
  expect(await gravados(a.titular)).toEqual([]);
});

// As listas do domínio e as regras da tabela são escritas em dois lugares: aqui se encontram.
it("o banco aceita todos os códigos das listas", async () => {
  const a = await ambiente.pessoa();
  // De trás para a frente, para o primeiro passo de cada lista já ser uma troca do padrão.
  const passos = (campo: string, codigos: readonly unknown[]) =>
    codigos.toReversed().map((codigo): [string, unknown] => [campo, codigo]);
  for (const [campo, next] of [
    ...passos("haircut", CORTES),
    ...passos("hair_color", CORES_DE_CABELO),
    ...passos("glasses", OCULOS),
    ...passos("tone", TONS),
    ...passos("shirt", CAMISETAS),
    ...passos("visible", [true, false]),
  ]) {
    const visto = await personagemDe(a);
    const resposta = await mudar(a, visto.version, { [campo]: { seen: visto[campo], next } });
    expect(resposta.corpo.receipt.result, `${campo}: ${next}`).toBe("applied");
  }
});

it("a exportação traz só a escolha da conta, e a exclusão da conta a leva", async () => {
  const [a, b] = [await ambiente.pessoa(), await ambiente.pessoa()];
  const exportar = () =>
    comoPessoa(a, (contexto) => habitosNoServidor.dadosDaConta.exportar(contexto));
  expect(await exportar()).toMatchObject({ personagem: null });
  for (const [pessoa, tom] of [
    [a, "tom_2"],
    [b, "tom_4"],
  ] as const) {
    const resposta = await mudar(pessoa, 1, { tone: { seen: "tom_1", next: tom } });
    expect(resposta.corpo.receipt.result).toBe("applied");
  }
  expect((await exportar()).personagem).toEqual({
    ...APARENCIA_INICIAL_DO_PERSONAGEM,
    tone: "tom_2",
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
  await comoPessoa(a, (contexto) => habitosNoServidor.dadosDaConta.excluirDoTitular(contexto));
  await comoPessoa(a, (contexto) => contaNoServidor.dadosDaConta.excluirDoTitular(contexto));
  await apagarLinhaDaConta(ambiente.banco, a.titular);
  expect(await gravados(a.titular)).toEqual([]);
  expect(await personagemDe(b)).toMatchObject({ tone: "tom_4" });
});

it("o postal sai do histórico do serviço, e corrigir, arquivar e ocultar o mantêm certo", async () => {
  const a = await ambiente.pessoa();
  const id = await criar(ambiente, a, { name: "Ler", weekly_target: 1 });
  const segundas = ["2026-03-16", "2026-03-23", "2026-03-30", "2026-04-06"];
  for (const [posicao, segunda] of segundas.entries()) {
    if (posicao) dias(7);
    expect((await marcar(a, id, segunda)).corpo.receipt.result).toBe("applied");
  }
  const postal = { habito: id, nome: "Ler", icone: "target", dia: "2026-04-06" };
  expect((await rotina(a)).postais).toEqual([postal]);

  await desmarcar(a, id, "2026-03-23");
  expect((await rotina(a)).postais).toEqual([]);
  await marcar(a, id, "2026-03-23");
  expect((await rotina(a)).postais).toEqual([postal]);

  const arquivado = await a.comando("arquivarHabito", {
    entity_id: id,
    observed_version: 1,
    changes: { archived: { seen: false, next: true } },
  });
  expect(arquivado.corpo.receipt.result).toBe("applied");
  const oculto = await mudar(a, 1, { visible: { seen: true, next: false } });
  expect(oculto.corpo.receipt.result).toBe("applied");
  const depois = await rotina(a);
  expect(depois.arquivados).toMatchObject([{ id }]);
  expect(depois.postais).toEqual([postal]);
});
