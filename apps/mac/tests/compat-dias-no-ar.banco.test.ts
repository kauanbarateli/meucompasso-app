import type { Id } from "@app/base/identificadores";
import { diaCivil, fuso as validarFuso } from "@app/base/tempo";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { habitosNoServidor } from "@app/habitos/servidor";
import { tarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { campoDoDia } from "../../../modules/habitos/contrato.ts";
import { type LinhasDaRotina, montarRotina } from "../../../modules/habitos/dominio.ts";
import {
  detalheDoHabito,
  leituraDosHabitosDoMotor,
  listaDeHabitos,
  rotinaDeHabitos,
} from "../../../modules/habitos/local.ts";
import type { RegistroLocal } from "../../../packages/sync/motor.ts";
import { textosAtuais } from "../../web/legal/textos.ts";

const TIPOS = ["tarefa", "habito"];
const DIA = 24 * 60 * 60 * 1000;

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, tarefasNoServidor, habitosNoServidor],
    conta: contaNoServidor,
  });
});
afterAll(() => ambiente?.fechar());

async function pessoaComAceite() {
  const pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  return pessoa;
}

type Mudanca = { type: string; entity_id: string; version: number } & (
  | { operation: "upsert"; fields: RegistroLocal["fields"] }
  | { operation: "delete" }
);

async function receber(pessoa: Pessoa, cursor: string | null, types?: string[]) {
  const request_id = ambiente.novoId();
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ contract: "sync/v1", request_id, cursor, ...(types && { types }) }),
    }),
  );
  expect(resposta.status).toBe(200);
  return (await resposta.json()) as { status: string; cursor: string; changes: Mudanca[] };
}

/** A cópia como o motor a guarda: um registro por identificador, com campos simples. */
function copia() {
  const registros = new Map<string, RegistroLocal>();
  return {
    aplicar(mudancas: readonly Mudanca[]) {
      for (const mudanca of mudancas) {
        if (mudanca.operation === "delete") registros.delete(mudanca.entity_id);
        else {
          const { type, entity_id, version, fields } = mudanca;
          registros.set(entity_id, { type, entity_id, version, fields });
        }
      }
    },
    leitura: () =>
      leituraDosHabitosDoMotor({
        registros: [...registros.values()].map((registro) => ({
          ...registro,
          epoca: null,
          apos: null,
          situacao: "em_dia" as const,
        })),
        pendencias: [],
      }),
  };
}

/** A ordem das listas não é promessa de nenhum dos dois lados. */
const emOrdem = ({ hoje, fuso, habitos }: LinhasDaRotina) => ({
  hoje,
  fuso,
  habitos: habitos.map((habito) => ({
    ...habito,
    metas: [...habito.metas].sort((a, b) => a.desde.localeCompare(b.desde)),
    paradas: [...habito.paradas].sort((a, b) => a.de.localeCompare(b.de)),
    marcas: [...habito.marcas].sort(),
  })),
});

async function aplicado(pessoa: Pessoa, comando: string, id: Id, changes: object) {
  const resposta = await pessoa.comando(comando, {
    entity_id: id,
    observed_version: comando === "criarHabito" ? null : 1,
    changes: changes as never,
  });
  expect(resposta.corpo.receipt?.result).toBe("applied");
}

async function criar(pessoa: Pessoa, name: string) {
  const id = ambiente.novoId();
  await aplicado(pessoa, "criarHabito", id, {
    name: { next: name },
    weekly_target: { next: 3 },
    icon: { next: "book" },
  });
  return id;
}

const marca = (dia: string, marcar: boolean) => ({
  [campoDoDia(dia)]: { seen: !marcar, next: marcar },
});

it("com dias gravados pelo serviço novo, a versão no ar lê, marca e edita como antes", async () => {
  const a = await pessoaComAceite();
  const escolhido = await criar(a, "Caminhar");
  const comum = await criar(a, "Ler");
  await aplicado(a, "marcarDia", escolhido, marca("2026-03-16", true));
  const metas = (id: Id) =>
    ambiente.comoAdmin("SELECT weekly_target, week_days FROM habit_goals WHERE habit_id = $1", [
      id,
    ]);
  // Quem não diz os dias, como a versão no ar, grava zero na coluna nova.
  expect(await metas(comum)).toEqual([{ weekly_target: 3, week_days: 0 }]);
  // O serviço novo grava os dias na linha da meta; aqui o banco recebe o mesmo que ele gravaria.
  await ambiente.comoAdmin("UPDATE habit_goals SET week_days = 21 WHERE habit_id = $1", [
    escolhido,
  ]);

  const mac = copia();
  const carga = await receber(a, null, TIPOS);
  expect(carga.status).toBe("ok");
  expect(carga.changes.find(({ entity_id }) => entity_id === escolhido)).toMatchObject({
    fields: { weekdays_2026_03_16: 21 },
  });
  mac.aplicar(carga.changes);

  const fuso = validarFuso("America/Sao_Paulo");
  const igual = async () => {
    const agora = ambiente.relogio.agora();
    const remoto: LinhasDaRotina = (await a.consulta("rotinaDeHabitos")).corpo.data;
    const local = await rotinaDeHabitos(mac.leitura(), { agora, fuso });
    expect(emOrdem(local)).toEqual(emOrdem(remoto));
    expect(montarRotina(local)).toEqual(montarRotina(remoto));
    expect(await listaDeHabitos(mac.leitura())).toEqual(
      (await a.consulta("listaDeHabitos")).corpo.data,
    );
    for (const id of [escolhido, comum]) {
      expect(await detalheDoHabito(mac.leitura(), { id }, { agora, fuso })).toEqual(
        (await a.consulta("detalheDoHabito", { id })).corpo.data,
      );
    }
  };
  await igual();

  // Terça está fora dos dias do serviço novo; a versão no ar marca e muda a meta mesmo assim.
  ambiente.relogio.avancar(DIA);
  await aplicado(a, "marcarDia", escolhido, marca("2026-03-17", true));
  await aplicado(a, "editarHabito", escolhido, { weekly_target: { seen: 3, next: 5 } });
  expect(await metas(escolhido)).toEqual([{ weekly_target: 5, week_days: 21 }]);
  const depois = await receber(a, carga.cursor, TIPOS);
  expect(depois.status).toBe("ok");
  mac.aplicar(depois.changes);
  await igual();
});
