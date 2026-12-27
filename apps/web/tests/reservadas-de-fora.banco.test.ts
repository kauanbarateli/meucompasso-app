/** Dinheiro, avisos e Cofre não existem para quem é de fora, mesmo com todas as capacidades. */
import { criarCofreNoServidor } from "@app/cofre/servidor";
import { criarApi } from "@app/servidor/api";
import type { AcessoDaOperacao } from "@app/servidor/modulo";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CAPACIDADES_DOS_APLICATIVOS } from "../servidor/aplicativos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

// O Cofre fica liberado no teste para que a recusa prove a reserva, não o interruptor.
const modulos = MODULOS.map((modulo) =>
  modulo.id === "cofre" ? criarCofreNoServidor(() => true) : modulo,
);
const reservados = modulos.filter(({ id }) => ["financas", "avisos", "cofre"].includes(id));
const consultas = reservados.flatMap((modulo) => Object.keys(modulo.consultas));
const comandos = reservados.flatMap((modulo) => Object.keys(modulo.comandos));
/** Todas: as delegáveis e as que as áreas reservadas pedem. */
const todasAsCapacidades = new Set([
  ...CAPACIDADES_DOS_APLICATIVOS.map(({ nome }) => nome),
  ...reservados.flatMap((modulo) =>
    [...Object.values(modulo.comandos), ...Object.values(modulo.consultas)].flatMap(
      (porta: AcessoDaOperacao) =>
        porta.soNoAplicativo && porta.capacidadeDoAplicativo ? [porta.capacidadeDoAplicativo] : [],
    ),
  ),
]);

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos, conta: CONTA });
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

it("são as 69 operações de Finanças, Avisos e Cofre, e nenhuma é delegável", () => {
  expect(consultas.length + comandos.length).toBe(69);
  expect(comandos).toEqual(
    expect.arrayContaining(["recomecarCofre", "trocarCofrePorRecuperacao", "trocarCofrePorSenha"]),
  );
  for (const modulo of reservados) {
    for (const [nome, porta] of Object.entries({ ...modulo.consultas, ...modulo.comandos })) {
      expect(porta.soNoAplicativo, nome).toBe(true);
      expect(porta.capacidade, nome).toBeUndefined();
    }
  }
});

describe.each([
  { quem: "Mac de fora", canal: "mac", capacidades: todasAsCapacidades },
  { quem: "agente", canal: "agente", capacidades: todasAsCapacidades },
  { quem: "agente com tudo", canal: "agente", capacidades: "todas" as const },
] as const)("$quem", ({ canal, capacidades }) => {
  it("recebe de cada uma a mesma recusa do que não existe, e nada é gravado", async () => {
    const api = criarApi({
      ...ambiente.fontes,
      modulos: [...ambiente.fontes.modulos, CONTA],
      sessoes: {
        sessaoDe: async () => ({
          titular: a.titular,
          canal,
          cliente: "sintetico",
          doAplicativo: false,
          capacidades,
        }),
      },
    });
    const resumo = async (resposta: Response) => ({
      status: resposta.status,
      corpo: (await resposta.text()).replace(/"request_id":"[^"]+"/u, '"request_id":"-"'),
    });
    const consulta = (nome: string) => new Request(`${ORIGEM}/api/v1/consultas/${nome}`);
    const envelope = a.envelope("criarContaAPagar", { entity_id: ambiente.novoId(), changes: {} });
    const comando = (command: string) =>
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ ...envelope, command }),
      });
    // Uma consulta liberada pode levar outras junto: a reservada também não entra por aí.
    const deCarona = (nome: string) =>
      api.tratar(consulta("minhaConta"), { consultasAdicionais: [nome] });

    const semConsulta = await resumo(await api.tratar(consulta("consultaAusente")));
    const semComando = await resumo(await api.tratar(comando("comandoAusente")));
    const semCarona = await resumo(await deCarona("consultaAusente"));
    expect(semConsulta.status).not.toBe(200);
    expect(semComando.status).not.toBe(200);

    for (const nome of consultas) {
      expect(await resumo(await api.tratar(consulta(nome))), nome).toEqual(semConsulta);
      expect(await resumo(await deCarona(nome)), nome).toEqual(semCarona);
    }
    for (const nome of comandos) {
      expect(await resumo(await api.tratar(comando(nome))), nome).toEqual(semComando);
    }
    for (const tabela of [
      "bills",
      "ledger_entries",
      "budgets",
      "savings_goals",
      "goal_contributions",
      "credit_cards",
      "card_purchases",
      "card_items",
      "card_payments",
      "card_payment_parts",
      "notices",
      "money_preferences",
    ]) {
      expect(
        await ambiente.comoAdmin(`SELECT 1 FROM ${tabela} WHERE owner_id = $1`, [a.titular]),
        tabela,
      ).toEqual([]);
    }
  });
});

it.each(["mac", "agente"] as const)(
  "%s de fora não alcança as conversas do assistente",
  async (canal) => {
    const api = criarApi({
      ...ambiente.fontes,
      modulos: [...ambiente.fontes.modulos, CONTA],
      sessoes: {
        sessaoDe: async () => ({
          titular: a.titular,
          canal,
          cliente: "sintetico",
          doAplicativo: false,
          capacidades: "todas" as const,
        }),
      },
    });
    const pergunta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/perguntaLivre`, {
        method: "POST",
        headers: { origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ id: ambiente.novoId(), pergunta: "Pergunta sintética" }),
      }),
    );
    expect(pergunta.status).not.toBe(200);
    expect(
      (await api.tratar(new Request(`${ORIGEM}/api/v1/consultas/conversasDoAssistente`))).status,
    ).not.toBe(200);
    const apagar = await api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(
          a.envelope("apagarConversaDoAssistente", {
            entity_id: ambiente.novoId(),
            observed_version: 1,
          }),
        ),
      }),
    );
    if (apagar.status === 200) expect((await apagar.json()).receipt?.result).not.toBe("applied");
  },
);
