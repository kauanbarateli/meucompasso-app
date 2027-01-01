/** Capturar sem rede no Mac, com o motor de verdade contra a API de verdade. */
import { catalogoLocalDeCaptura } from "@app/captura/local";
import {
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type Operacao,
  type PortaDeDados,
  type Recibo,
} from "@app/cliente/dados";
import { aceitar } from "@app/conta/servidor";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import type { RespostaDeEnvio, RespostaDeRecebimento } from "@app/sync/protocolo";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { textosAtuais } from "../../web/legal/textos.ts";
import { CONTA, MODULOS } from "../../web/servidor/montagem.ts";
import { ligarCapturaAoMotor } from "../pacote/captura-do-motor.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterAll(() => ambiente?.fechar());

type Rede = "no_ar" | "fora" | "perde_resposta" | "muda";

async function mac() {
  const pessoa: Pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  const armazem = armazemEmMemoria(pessoa.titular);
  const rede: { estado: Rede } = { estado: "no_ar" };
  const semInternet = () => new FalhaDeDados("sem_internet", "Sem internet.");

  const servico: PortaDeDados = {
    conta: pessoa.titular,
    async consultar(nome, parametros) {
      if (rede.estado === "fora") throw semInternet();
      return (await pessoa.consulta(nome, parametros)).corpo.data;
    },
    async enviar(operacao) {
      if (rede.estado === "fora") throw semInternet();
      // O app fecha antes de o envio voltar.
      if (rede.estado === "muda") return new Promise<Recibo>(() => {});
      const { corpo } = await pessoa.enviar(operacao);
      if (rede.estado === "perde_resposta") {
        throw new FalhaDeDados("sem_resposta", "Sem resposta.");
      }
      if (!corpo.receipt) throw new FalhaDeDados(corpo.error.code, corpo.error.message);
      return corpo.receipt as Recibo;
    },
  };

  /** Cada chamada é o app aberto de novo sobre o mesmo armazém. */
  function abrir() {
    const motor = criarMotor({
      catalogo: catalogoLocalDeCaptura,
      armazem,
      ids: { novo: ambiente.novoId },
      relogio: ambiente.relogio,
      transporte: {
        titular: pessoa.titular,
        async receber(pedido) {
          if (rede.estado === "fora") throw semInternet();
          const resposta = await ambiente.api.tratar(
            new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
              method: "POST",
              headers: {
                ...pessoa.cabecalhos,
                origin: ORIGEM,
                "content-type": "application/json",
              },
              body: JSON.stringify(pedido),
            }),
          );
          return (await resposta.json()) as RespostaDeRecebimento;
        },
        async enviar(pedido) {
          if (rede.estado === "fora") throw semInternet();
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
    const porta = ligarCapturaAoMotor(
      servico,
      { ...motor, retomar: () => {} },
      () => true,
      () => rede.estado === "fora",
    );
    return { motor, porta };
  }

  const operacao = (
    command: string,
    entity_id: string,
    changes: Operacao["changes"],
    { observed_version = null, after = null }: Partial<Operacao> = {},
  ): Operacao => ({
    contract: "sync/v1",
    command,
    operation_id: ambiente.novoId(),
    entity_id,
    observed_version,
    after,
    changes,
    created_at: ambiente.relogio.agora(),
  });
  const criar = (id: string, texto: string) =>
    operacao("criarCaptura", id, { text: { next: texto } });
  const converter = (id: string, after: string, tipo = "tarefa") =>
    operacao(
      "converterCaptura",
      id,
      {
        destination_type: { seen: null, next: tipo },
        destination_id: { seen: null, next: ambiente.novoId() },
        destination_fields: { seen: null, next: "{}" },
      },
      { observed_version: 1, after },
    );

  const noServico = async () => ({
    capturas: await ambiente.comoAdmin<{ content: string; destination_type: string | null }>(
      "SELECT content, destination_type FROM captures WHERE owner_id = $1",
      [pessoa.titular],
    ),
    tarefas: await ambiente.comoAdmin("SELECT 1 FROM tasks WHERE owner_id = $1", [pessoa.titular]),
  });

  return { rede, abrir, criar, converter, noServico };
}

it("sem rede, criar e converter esperam na fila, sobrevivem ao app fechado e chegam uma vez", async () => {
  const { rede, abrir, criar, converter, noServico } = await mac();
  rede.estado = "fora";
  const { porta } = abrir();
  const id = ambiente.novoId();
  const criacao = criar(id, "Ideia sem rede");

  await expect(porta.enviar(criacao)).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  await expect(porta.enviar(converter(id, criacao.operation_id))).rejects.toBeInstanceOf(
    FalhaGuardadaNaFila,
  );

  const reaberto = abrir();
  expect(await reaberto.porta.consultar("capturas")).toMatchObject({
    pendentes: [],
    convertidas: [{ id, text: "Ideia sem rede", destination: { type: "tarefa" } }],
    so_deste_aparelho: true,
  });
  expect((await noServico()).capturas).toEqual([]);

  rede.estado = "no_ar";
  await reaberto.motor.sincronizar();

  const { capturas, tarefas } = await noServico();
  expect(capturas).toEqual([{ content: "Ideia sem rede", destination_type: "tarefa" }]);
  expect(tarefas).toHaveLength(1);
});

it("fechar o app entre guardar e enviar não perde o texto", async () => {
  const { rede, abrir, criar, noServico } = await mac();
  rede.estado = "muda";
  const antes = abrir();
  const id = ambiente.novoId();
  void antes.porta.enviar(criar(id, "Fechou no meio"));
  await vi.waitFor(async () => {
    expect((await antes.motor.visao()).pendencias).toMatchObject([{ estado: "conferir" }]);
  });
  antes.motor.encerrar();

  rede.estado = "fora";
  const reaberto = abrir();
  await vi.waitFor(async () => {
    expect((await reaberto.motor.visao()).pendencias).toMatchObject([{ estado: "pendente" }]);
  });
  expect(await reaberto.porta.consultar("contagemDeCapturas")).toEqual({ pendentes: 1 });

  rede.estado = "no_ar";
  await reaberto.motor.sincronizar();

  expect((await noServico()).capturas).toEqual([
    { content: "Fechou no meio", destination_type: null },
  ]);
});

it("com a resposta perdida, o reenvio da fila não duplica", async () => {
  const { rede, abrir, criar, noServico } = await mac();
  rede.estado = "perde_resposta";
  const { porta, motor } = abrir();

  await expect(porta.enviar(criar(ambiente.novoId(), "Uma vez só"))).rejects.toBeInstanceOf(
    FalhaGuardadaNaFila,
  );
  rede.estado = "no_ar";
  await motor.sincronizar();

  expect((await noServico()).capturas).toHaveLength(1);
  expect((await motor.visao()).pendencias).toEqual([]);
});

it("com resposta do serviço, nada fica preso na fila, aplicada ou recusada", async () => {
  const { abrir, criar, converter } = await mac();
  const { porta, motor } = abrir();
  const id = ambiente.novoId();
  const criacao = criar(id, "Com rede");

  await expect(porta.enviar(criacao)).resolves.toMatchObject({ result: "applied" });
  await expect(
    porta.enviar(converter(id, criacao.operation_id, "inexistente")),
  ).resolves.toMatchObject({ result: "rejected", code: "destino_indisponivel" });

  expect((await motor.visao()).pendencias).toEqual([]);
});
