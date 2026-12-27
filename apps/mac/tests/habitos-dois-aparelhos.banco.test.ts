/** MC14-03: o Mac sem internet e o navegador no mesmo hábito, contra o serviço de verdade. */
import { diaCivil, instante } from "@app/base/tempo";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { catalogoLocalDeHabitos, leituraDosHabitosDoMotor, marcasNaFila } from "@app/habitos/local";
import { habitosNoServidor } from "@app/habitos/servidor";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor, type Motor } from "@app/sync/motor";
import type { RespostaDeEnvio, RespostaDeRecebimento } from "@app/sync/protocolo";
import { tarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { campoDoDia } from "../../../modules/habitos/contrato.ts";
import { mudadosEmOutroLugar } from "../../../modules/habitos/dominio.ts";
import { textosAtuais } from "../../web/legal/textos.ts";

const DIA = 24 * 60 * 60 * 1000;

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    // O recebimento parte das tarefas: sem o módulo delas, a rota responde que não existe.
    modulos: [contaNoServidor, tarefasNoServidor, habitosNoServidor],
    conta: contaNoServidor,
  });
});
afterAll(() => ambiente?.fechar());

/** O motor do Mac sobre a API, com a rede que o teste desliga e o relógio que ele adianta. */
function mac(pessoa: Pessoa) {
  const rede = { fora: false };
  let desvio = 0;
  const motor = criarMotor({
    catalogo: catalogoLocalDeHabitos,
    armazem: armazemEmMemoria(pessoa.titular),
    ids: { novo: ambiente.novoId },
    relogio: {
      agora: () => instante(new Date(Date.parse(ambiente.relogio.agora()) + desvio).toISOString()),
    },
    transporte: {
      titular: pessoa.titular,
      async receber(pedido) {
        if (rede.fora) throw new Error("sem rede");
        const resposta = await ambiente.api.tratar(
          new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
            method: "POST",
            headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
            body: JSON.stringify({ ...pedido, types: ["tarefa", "habito"] }),
          }),
        );
        // Um recebimento recusado deixaria a cópia vazia e o teste falharia mais adiante.
        expect(resposta.status).toBe(200);
        return (await resposta.json()) as RespostaDeRecebimento;
      },
      async enviar(pedido) {
        if (rede.fora) throw new Error("sem rede");
        const results: Extract<RespostaDeEnvio, { results: unknown }>["results"] = [];
        for (const comando of pedido.commands) {
          const { corpo } = await pessoa.enviar(comando);
          results.push(
            corpo.receipt
              ? { operation_id: comando.operation_id, receipt: corpo.receipt }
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
  return {
    motor,
    rede,
    adiantarRelogio(dias: number) {
      desvio += dias * DIA;
    },
  };
}

async function marcarNoMac(motor: Motor, id: string, dia: string, marcado: boolean) {
  const registro = (await motor.visao()).registros.find((outro) => outro.entity_id === id);
  if (!registro) throw new Error("O hábito não está na cópia.");
  const campo = campoDoDia(diaCivil(dia));
  await motor.registrar({
    command: marcado ? "marcarDia" : "desmarcarDia",
    entityId: id,
    visto: { ...registro, fields: { ...registro.fields, [campo]: !marcado } },
    changes: { [campo]: marcado },
  });
}

const marcarNaWeb = (pessoa: Pessoa, id: string, dia: string, marcado: boolean) =>
  pessoa.comando(marcado ? "marcarDia" : "desmarcarDia", {
    entity_id: id,
    observed_version: 1,
    changes: { [campoDoDia(diaCivil(dia))]: { seen: !marcado, next: marcado } },
  });

async function marcasNoServico(pessoa: Pessoa) {
  const [habito] = (await pessoa.consulta("rotinaDeHabitos")).corpo.data.habitos;
  return [...habito.marcas].sort();
}

async function preparar() {
  const pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  // O hábito começa dias antes, para haver ontem.
  const id = ambiente.novoId();
  const criado = await pessoa.comando("criarHabito", {
    entity_id: id,
    changes: {
      name: { next: "Ler" },
      weekly_target: { next: 3 },
      icon: { next: "book" },
    },
  });
  expect(criado.corpo.receipt?.result).toBe("applied");
  ambiente.relogio.avancar(2 * DIA);
  const aparelho = mac(pessoa);
  await aparelho.motor.sincronizar();
  return { pessoa, id, aparelho, hoje: ambiente.relogio.agora().slice(0, 10) };
}

it("marcado no Mac sem rede e no navegador, o dia conta uma vez", async () => {
  const { pessoa, id, aparelho, hoje } = await preparar();
  aparelho.rede.fora = true;
  await marcarNoMac(aparelho.motor, id, hoje, true);
  expect((await marcarNaWeb(pessoa, id, hoje, true)).corpo.receipt.result).toBe("applied");

  aparelho.rede.fora = false;
  await aparelho.motor.sincronizar();
  await aparelho.motor.sincronizar();

  expect(await marcasNoServico(pessoa)).toEqual([hoje]);
  expect(marcasNaFila(await aparelho.motor.visao()).filter(({ presa }) => presa)).toEqual([]);
});

it("a marca feita sem rede entra no dia em que foi feita", async () => {
  const { pessoa, id, aparelho, hoje } = await preparar();
  aparelho.rede.fora = true;
  await marcarNoMac(aparelho.motor, id, hoje, true);
  ambiente.relogio.avancar(DIA);

  aparelho.rede.fora = false;
  await aparelho.motor.sincronizar();

  expect(await marcasNoServico(pessoa)).toEqual([hoje]);
});

it("vale a última ação que o serviço recebeu, e o outro aparelho nota", async () => {
  const { pessoa, id, aparelho, hoje } = await preparar();
  await marcarNoMac(aparelho.motor, id, hoje, true);
  await aparelho.motor.sincronizar();
  const [confirmada] = (await aparelho.motor.visao()).registros;
  const versao = confirmada?.version ?? 0;

  expect((await marcarNaWeb(pessoa, id, hoje, false)).corpo.receipt.result).toBe("applied");
  await aparelho.motor.sincronizar();

  const lidos = await leituraDosHabitosDoMotor(await aparelho.motor.visao()).listar();
  expect(lidos[0]?.marcas).toEqual([]);
  const confirmado = { id, dia: diaCivil(hoje), marcado: true, versao };
  expect(mudadosEmOutroLugar([confirmado], lidos)).toEqual([confirmado]);

  // E o contrário: o desfazer da web primeiro, a marca do Mac depois.
  await marcarNoMac(aparelho.motor, id, hoje, true);
  await aparelho.motor.sincronizar();
  expect(await marcasNoServico(pessoa)).toEqual([hoje]);
});

it("relógio adiantado não cria dia futuro, e o resto da fila segue", async () => {
  const { pessoa, id, aparelho, hoje } = await preparar();
  aparelho.adiantarRelogio(3);
  const futuro = new Date(Date.parse(`${hoje}T00:00:00Z`) + 3 * DIA).toISOString().slice(0, 10);
  aparelho.rede.fora = true;
  await marcarNoMac(aparelho.motor, id, futuro, true);
  await marcarNoMac(aparelho.motor, id, hoje, true);

  aparelho.rede.fora = false;
  await aparelho.motor.sincronizar();

  expect(await marcasNoServico(pessoa)).toEqual([hoje]);
  const visao = await aparelho.motor.visao();
  expect(marcasNaFila(visao).filter(({ presa }) => presa)).toMatchObject([{ dia: futuro }]);
  const [habito] = await leituraDosHabitosDoMotor(visao).listar();
  expect(habito?.marcas).toEqual([hoje]);
});
