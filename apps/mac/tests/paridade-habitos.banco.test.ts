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

it("a cópia abastecida pela rota mostra os mesmos hábitos que o serviço, só da conta", async () => {
  const a = await pessoaComAceite();
  const b = await pessoaComAceite();
  const diario = await criar(a, "Alongar");
  const pausado = await criar(a, "Ler");
  const arquivado = await criar(a, "Correr");
  const alheio = await criar(b, "Só da conta B");
  await aplicado(a, "marcarDia", diario, marca("2026-03-16", true));
  await aplicado(a, "pausarHabito", pausado, { paused: { seen: false, next: true } });
  await aplicado(a, "arquivarHabito", arquivado, { archived: { seen: false, next: true } });

  const mac = copia();
  const carga = await receber(a, null, TIPOS);
  expect(carga.status).toBe("ok");
  expect(carga.changes.map(({ entity_id }) => entity_id)).not.toContain(alheio);
  mac.aplicar(carga.changes);

  // O dia seguinte: marca de hoje, desfazer de ontem, meta nova e retomada entram pelo diário.
  ambiente.relogio.avancar(DIA);
  await aplicado(a, "marcarDia", diario, marca("2026-03-17", true));
  await aplicado(a, "desmarcarDia", diario, marca("2026-03-16", false));
  await aplicado(a, "editarHabito", diario, { weekly_target: { seen: 3, next: 5 } });
  await aplicado(a, "retomarHabito", pausado, { paused: { seen: true, next: false } });
  // Os dias escolhidos chegam à cópia e saem dela, sem internet, como no serviço.
  const combinado = await criar(a, "Nadar");
  await aplicado(a, "editarHabito", combinado, {
    weekly_target: { seen: 3, next: 2 },
    week_days: { seen: 0, next: 10 },
  });
  const depois = await receber(a, carga.cursor, TIPOS);
  expect(depois.status).toBe("ok");
  mac.aplicar(depois.changes);

  const fuso = validarFuso("America/Sao_Paulo");
  const agora = ambiente.relogio.agora();
  const remoto: LinhasDaRotina = (await a.consulta("rotinaDeHabitos")).corpo.data;
  const local = await rotinaDeHabitos(mac.leitura(), { agora, fuso });
  expect(emOrdem(local)).toEqual(emOrdem(remoto));
  expect(local.hoje).toBe(diaCivil("2026-03-17"));
  expect(montarRotina(local)).toEqual(montarRotina(remoto));
  expect(montarRotina(local).habitos.find(({ id }) => id === combinado)).toMatchObject({
    escolhidos: 10,
    meta: 2,
  });
  expect(await listaDeHabitos(mac.leitura())).toEqual(
    (await a.consulta("listaDeHabitos")).corpo.data,
  );
  for (const id of [diario, pausado, arquivado, combinado]) {
    expect(await detalheDoHabito(mac.leitura(), { id }, { agora, fuso })).toEqual(
      (await a.consulta("detalheDoHabito", { id })).corpo.data,
    );
  }
  expect(await detalheDoHabito(mac.leitura(), { id: alheio }, { agora, fuso })).toBeNull();
});

it("o app que não pede hábitos não os recebe, e passar a pedir refaz a carga", async () => {
  const a = await pessoaComAceite();
  const id = await criar(a, "Alongar");

  const antigo = await receber(a, null);
  expect(antigo.status).toBe("ok");
  expect(antigo.changes).toEqual([]);
  await aplicado(a, "marcarDia", id, marca(diaDeHoje(), true));
  expect((await receber(a, antigo.cursor)).changes).toEqual([]);

  // O cursor de só tarefas não sabe o que ficou para trás: o app atualizado carrega tudo.
  expect((await receber(a, antigo.cursor, TIPOS)).status).toBe("cursor_expired");
  const novo = await receber(a, null, TIPOS);
  expect(novo.changes).toMatchObject([{ entity_id: id, type: "habito" }]);
  expect((await receber(a, novo.cursor)).status).toBe("cursor_expired");
});

const diaDeHoje = () => ambiente.relogio.agora().slice(0, 10);
