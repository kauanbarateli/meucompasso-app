/**
 * Todo módulo sabe apagar o que é do titular, e a ordem da exclusão sai das referências do banco:
 * módulo que referencia outro sai antes dele, sem ninguém ter de lembrar (ADR 0070).
 */

import { lerReferencias, ordemDaExclusao, RAIZ_DA_CONTA } from "@app/servidor/eliminacao";
import { definirServidor, type ModuloNoServidor } from "@app/servidor/modulo";
import { type Ambiente, abrirAmbiente } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
});
afterAll(() => ambiente?.fechar());

const referencias = async () => {
  const pessoa = await ambiente.pessoa();
  return ambiente.banco.comoPessoa(pessoa.titular, lerReferencias);
};

it("todo módulo registrado sabe apagar o que é do titular", () => {
  const semFuncao = MODULOS.filter(
    ({ dadosDaConta }) => typeof dadosDaConta.excluirDoTitular !== "function",
  ).map(({ id }) => id);
  expect(semFuncao).toEqual([]);
});

it("quem referencia a tabela de outro módulo sai antes dele", async () => {
  const lidas = await referencias();
  const dono = new Map(
    MODULOS.flatMap(({ id, inventario }) => inventario.map(({ tabela }) => [tabela, id])),
  );
  const ordem = ordemDaExclusao(MODULOS, lidas).map(({ id }) => id);
  const entreModulos = lidas.flatMap(({ de, para }) => {
    const [filho, pai] = [dono.get(de), para === RAIZ_DA_CONTA ? undefined : dono.get(para)];
    return filho && pai && filho !== pai ? [{ filho, pai }] : [];
  });

  expect(ordem).toHaveLength(MODULOS.length);
  expect(entreModulos).toContainEqual({ filho: "projetos", pai: "tarefas" });
  expect(entreModulos).toContainEqual({ filho: "clickup", pai: "conexoes" });
  expect(
    entreModulos.filter(({ filho, pai }) => ordem.indexOf(filho) > ordem.indexOf(pai)),
  ).toEqual([]);
});

/**
 * `jobs` sai antes dos módulos. Qualquer outra tabela sem dono aqui travaria a exclusão. A raiz
 * da conta não conta: nenhum módulo a apaga, e ela sai por último, pelo serviço.
 */
it("nenhuma tabela fora dos módulos referencia a de um módulo", async () => {
  const lidas = await referencias();
  const deModulo = new Set(MODULOS.flatMap(({ inventario }) => inventario.map((t) => t.tabela)));
  deModulo.delete(RAIZ_DA_CONTA);
  const presas = lidas.filter(({ de, para }) => deModulo.has(para) && !deModulo.has(de));
  expect(presas.filter(({ de }) => de !== "public.jobs")).toEqual([]);
});

function modulo(id: string): ModuloNoServidor {
  return definirServidor({
    id,
    desativacao: { desativavel: false, motivo: "ensaio" },
    inventario: [
      {
        tabela: `public.${id}`,
        colunas: {},
        guarda: "ensaio",
        para: "ensaio",
        prazo: "ensaio",
        recebe: [],
      },
    ],
    comandos: {},
    consultas: {},
    dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
  });
}

it("um módulo novo com referência sai antes, e referência em círculo não passa", () => {
  const lista = [modulo("antigo"), modulo("outro"), modulo("novo")];
  const nova = { de: "public.novo", para: "public.antigo" };

  expect(ordemDaExclusao(lista, [nova]).map(({ id }) => id)).toEqual(["outro", "novo", "antigo"]);
  // Quem guarda a raiz não precisa sair por último só porque todos a referenciam.
  const raiz = [{ ...modulo("antigo"), inventario: modulo("accounts").inventario }, modulo("novo")];
  expect(
    ordemDaExclusao(raiz, [{ de: "public.novo", para: RAIZ_DA_CONTA }]).map(({ id }) => id),
  ).toEqual(["antigo", "novo"]);
  expect(() =>
    ordemDaExclusao(lista, [nova, { de: "public.antigo", para: "public.novo" }]),
  ).toThrow("círculo");
});
