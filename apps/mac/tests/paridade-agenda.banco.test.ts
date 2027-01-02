/**
 * MC11-03: a semana lida da cópia é a mesma do serviço, e o que se muda sem rede chega uma vez.
 * Motor, API e banco de verdade; o armazém fica em memória. Só dados sintéticos.
 */
import {
  catalogoLocalDaAgenda,
  comandoParaAFila,
  comandoParaOServico,
  leituraDaAgendaDoMotor,
  reciboParaAFila,
  semanaDaAgenda,
} from "@app/agenda/local";
import { diaCivil, fuso, instante } from "@app/base/tempo";
import { aceitar } from "@app/conta/servidor";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import type { RespostaDeEnvio, RespostaDeRecebimento } from "@app/sync/protocolo";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { textosAtuais } from "../../web/legal/textos.ts";
import { CONTA, MODULOS } from "../../web/servidor/montagem.ts";

const DIA = 24 * 60 * 60 * 1000;
const TIPOS = ["tarefa", "evento", "reserva", "preferencia_agenda_google"];
const ZONA = fuso("America/Sao_Paulo");
/** A visão corta a janela pelo relógio do banco: as datas partem de hoje de verdade. */
const daquiA = (dias: number) =>
  diaCivil(new Date(Date.now() + dias * DIA).toISOString().slice(0, 10));

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterAll(() => ambiente?.fechar());

const horario = (dias: number, time: string) => ({
  date: daquiA(dias),
  time,
  time_zone: ZONA,
  duration_minutes: 60,
});

const novoEvento = (title: string, dias: number) => ({
  title: { next: title },
  category: { next: "work" },
  location: { next: "" },
  description: { next: "" },
  quando: { next: { schedule: horario(dias, "09:00"), recurrence: null } },
});

async function preparar() {
  const pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  const comandar = async (comando: string, id: string, changes: object) => {
    const { corpo } = await pessoa.comando(comando, { entity_id: id, changes: changes as never });
    expect(corpo.receipt?.result).toBe("applied");
  };
  const tarefa = ambiente.novoId();
  await comandar("criarTarefa", tarefa, {
    title: { next: "Ler o capítulo" },
    description: { next: "" },
    due_on: { next: null },
  });
  const evento = ambiente.novoId();
  await comandar("criarEvento", evento, novoEvento("Revisão", 7));
  const sai = ambiente.novoId();
  await comandar("criarEvento", sai, novoEvento("Sai sem rede", 7));
  return { pessoa, tarefa, evento, sai };
}

function mac(pessoa: Pessoa) {
  const rede = { fora: false };
  const motor = criarMotor({
    catalogo: catalogoLocalDaAgenda,
    armazem: armazemEmMemoria(pessoa.titular),
    ids: { novo: ambiente.novoId },
    relogio: ambiente.relogio,
    transporte: {
      titular: pessoa.titular,
      async receber(pedido) {
        if (rede.fora) throw new Error("sem rede");
        const resposta = await ambiente.api.tratar(
          new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
            method: "POST",
            headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
            body: JSON.stringify({ ...pedido, types: TIPOS }),
          }),
        );
        expect(resposta.status).toBe(200);
        return (await resposta.json()) as RespostaDeRecebimento;
      },
      async enviar(pedido) {
        if (rede.fora) throw new Error("sem rede");
        const results: Extract<RespostaDeEnvio, { results: unknown }>["results"] = [];
        for (const comando of pedido.commands) {
          const { corpo } = await pessoa.enviar(comandoParaOServico(comando));
          results.push(
            corpo.receipt
              ? {
                  operation_id: comando.operation_id,
                  receipt: reciboParaAFila(comando, corpo.receipt),
                }
              : { operation_id: comando.operation_id, error: corpo.error },
          );
        }
        return {
          contract: pedido.contract,
          epoch: pedido.epoch,
          request_id: pedido.request_id,
          server_time: ambiente.relogio.agora(),
          results,
        };
      },
    },
  });
  async function mudar(command: string, entity_id: string, changes: object) {
    const local = comandoParaAFila(
      { command, entity_id, changes: changes as never },
      await motor.visao(),
    );
    if (!local) throw new Error("O comando não entrou na fila.");
    await motor.registrar(local);
  }
  async function semana() {
    const lida = await semanaDaAgenda(
      leituraDaAgendaDoMotor(await motor.visao()),
      { date: daquiA(7) },
      { agora: instante(new Date().toISOString()), fuso: ZONA, copiadoEm: null },
    );
    return JSON.parse(JSON.stringify(lida.occurrences)) as { title: string }[];
  }
  return { motor, rede, mudar, semana };
}

const noServico = async (pessoa: Pessoa) =>
  (await pessoa.consulta("semanaDaAgenda", { date: daquiA(7) })).corpo.data.occurrences as {
    title: string;
  }[];

it("a semana da cópia é a do serviço, e o que se fez sem rede chega uma vez", async () => {
  const { pessoa, tarefa, evento, sai } = await preparar();
  const aparelho = mac(pessoa);
  await aparelho.motor.sincronizar();
  expect(await aparelho.semana()).toEqual(await noServico(pessoa));

  aparelho.rede.fora = true;
  await aparelho.mudar("criarReserva", ambiente.novoId(), {
    task_id: { next: tarefa },
    quando: { next: horario(7, "14:00") },
  });
  await aparelho.mudar("editarEvento", evento, {
    title: { seen: "Revisão", next: "Revisão final" },
  });
  // Editar e excluir o mesmo evento sem rede: a exclusão vai atrás da edição.
  await aparelho.mudar("editarEvento", sai, {
    title: { seen: "Sai sem rede", next: "Já vai sair" },
  });
  await aparelho.mudar("excluirEvento", sai, { delete_version: { seen: 1, next: null } });
  const semRede = await aparelho.semana();
  expect(semRede.map(({ title }) => title).sort()).toEqual(["Ler o capítulo", "Revisão final"]);

  aparelho.rede.fora = false;
  await aparelho.motor.sincronizar();
  await aparelho.motor.sincronizar();

  const remoto = await noServico(pessoa);
  expect(remoto.map(({ title }) => title).sort()).toEqual(["Ler o capítulo", "Revisão final"]);
  expect(await aparelho.semana()).toEqual(remoto);
  expect((await aparelho.motor.visao()).pendencias).toEqual([]);
});
