/** A imagem do topo do Painel no Mac: aparece e muda sem internet, e sai depois (ADR 0143). */
import { FalhaDeDados, FalhaGuardadaNaFila, type PortaDeDados } from "@app/cliente/dados";
import { catalogoLocalDaConta } from "@app/conta/local";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import { CONTRATO, type Comando } from "@app/sync/protocolo";
import { expect, it } from "vitest";
import { cenario, geradorRepetivel } from "../../../packages/sync/tests/apoio.ts";
import { ligarContaAoMotor } from "../pacote/conta-do-motor.ts";

const CONTA = "01990000-0000-7000-8000-000000000075";
const FOTO = "01990000-0000-7000-8000-0000000000f5";
const PAISAGEM = { image_id: null, focus_x: 5000, focus_y: 5000 };
const AFOTO = { image_id: FOTO, focus_x: 2500, focus_y: 7500 };

/**
 * Uma conta com foto num Mac que começa sem internet. Sem `escolha`, é a conta de antes de a
 * escolha existir.
 */
function capaNoMac({
  resultado = "applied",
  escolha = null,
  foto = FOTO,
}: {
  resultado?: "applied" | "conflict";
  escolha?: string | null;
  foto?: string | null;
} = {}) {
  const mundo = cenario();
  const ids = geradorRepetivel(mundo.relogio, 447);
  const rede = { fora: true };
  /** Tudo o que saiu deste Mac, na ordem: pela fila ou direto. */
  const saidas: string[] = [];
  const enviados: Comando[] = [];
  const motor = criarMotor({
    armazem: armazemEmMemoria(CONTA),
    relogio: mundo.relogio,
    ids,
    catalogo: catalogoLocalDaConta,
    registrosIniciais: [
      {
        type: "capaDoPainel",
        entity_id: CONTA,
        version: 1,
        fields: { choice: escolha, photo_id: foto, focus_x: 2500, focus_y: 7500 },
      },
    ],
    transporte: {
      titular: CONTA,
      async receber(pedido) {
        if (rede.fora) throw new Error("sem rede");
        return {
          contract: CONTRATO,
          request_id: pedido.request_id,
          status: "ok",
          server_time: mundo.relogio.agora(),
          epoch: "1",
          snapshot: pedido.cursor === null,
          changes: [],
          cursor: "1",
          has_more: false,
        };
      },
      async enviar(pedido) {
        if (rede.fora) throw new Error("sem rede");
        enviados.push(...pedido.commands);
        saidas.push(...pedido.commands.map(({ command }) => command));
        return {
          contract: CONTRATO,
          request_id: pedido.request_id,
          server_time: mundo.relogio.agora(),
          epoch: "1",
          results: pedido.commands.map(({ operation_id, entity_id }) => ({
            operation_id,
            receipt: {
              contract: CONTRATO,
              operation_id,
              entity_id,
              result: resultado,
              code: null,
              message: null,
              version: 2,
              change_number: resultado === "applied" ? 1 : null,
              recorded_at: mundo.relogio.agora(),
              conflicts:
                resultado === "conflict" ? [{ field: "choice", current: "sem_imagem" }] : [],
              last_change: null,
            },
          })),
        };
      },
    },
  });
  /** O que o serviço responde quando há internet. */
  const servico: { resposta: object } = {
    resposta: {
      id: CONTA,
      version: 2,
      cover: PAISAGEM,
      choice: "sem_imagem",
      photo: AFOTO,
      photo_available: true,
    },
  };
  const dados = ligarContaAoMotor(
    {
      conta: CONTA,
      async consultar() {
        if (rede.fora) throw new FalhaDeDados("sem_internet", "Sem internet.");
        return servico.resposta as never;
      },
      async enviar(operacao) {
        if (rede.fora) throw new FalhaDeDados("sem_internet", "Sem internet.");
        saidas.push(`direto:${operacao.command}`);
        return {
          operation_id: operacao.operation_id,
          entity_id: operacao.entity_id,
          result: "applied",
          code: null,
          message: null,
          version: 3,
        } as never;
      },
    } as PortaDeDados,
    {
      ...motor,
      retomar: async () => {
        if (!rede.fora) await motor.sincronizar();
      },
      temLeituraConferida: async () => true,
    },
    () => true,
    () => rede.fora,
  );
  const mudar = (command: string, changes: Record<string, { seen: unknown; next: unknown }>) =>
    dados.enviar({
      contract: "sync/v1",
      command,
      entity_id: CONTA,
      operation_id: ids.novo(),
      observed_version: 1,
      after: null,
      created_at: mundo.relogio.agora(),
      changes,
    });
  const escolher = (de: string, para: string) =>
    mudar("escolherCapaDoPainel", { choice: { seen: de, next: para } });
  const apagar = () => mudar("apagarFotoDaCapa", { photo_id: { seen: FOTO, next: null } });
  return { dados, motor, rede, saidas, enviados, servico, mudar, escolher, apagar };
}

it("sem internet, a conta de antes mostra a foto dela, ou a gravura 1 se não tiver", async () => {
  expect(await capaNoMac().dados.consultar("capaDoPainel")).toEqual({
    id: CONTA,
    version: 1,
    cover: AFOTO,
    choice: "foto_propria",
    photo: AFOTO,
    photo_available: true,
  });
  expect(await capaNoMac({ foto: null }).dados.consultar("capaDoPainel")).toEqual({
    id: CONTA,
    version: 1,
    cover: PAISAGEM,
    choice: "gravura_1",
    photo: null,
    photo_available: false,
  });
});

it("quem pede somente o serviço não ouve deste Mac se há onde guardar imagem", async () => {
  const { dados, rede, servico } = capaNoMac();
  const soDoServico = () => dados.consultar("capaDoPainel", undefined, { somenteServico: true });
  await expect(soDoServico()).rejects.toMatchObject({ codigo: "sem_internet" });
  rede.fora = false;
  expect(await soDoServico()).toEqual(servico.resposta);
});

it("sem internet a fila conserva a cena vista e envia só a troca de gravura", async () => {
  const { dados, motor, rede, enviados, escolher } = capaNoMac({ escolha: "farol", foto: null });
  expect(await dados.consultar("capaDoPainel")).toMatchObject({
    choice: "farol",
    photo_available: false,
  });
  await expect(escolher("farol", "baleia")).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  expect(await dados.consultar("capaDoPainel")).toMatchObject({ choice: "baleia", photo: null });
  expect(enviados).toHaveLength(0);
  rede.fora = false;
  await motor.sincronizar();
  expect(enviados).toMatchObject([
    { command: "escolherCapaDoPainel", changes: { choice: { seen: "farol", next: "baleia" } } },
  ]);
  expect((await motor.visao()).pendencias.filter((p) => p.estado !== "recebido")).toHaveLength(0);
});

it("sem internet a escolha muda na hora, guarda a foto e sai depois", async () => {
  const { dados, motor, rede, enviados, escolher } = capaNoMac();
  await expect(escolher("foto_propria", "gravura_2")).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  expect(await dados.consultar("capaDoPainel")).toMatchObject({
    cover: PAISAGEM,
    choice: "gravura_2",
    photo: AFOTO,
  });
  expect(enviados).toEqual([]);

  rede.fora = false;
  await motor.sincronizar();
  expect(enviados).toMatchObject([
    {
      command: "escolherCapaDoPainel",
      entity_id: CONTA,
      observed_version: 1,
      changes: { choice: { seen: "foto_propria", next: "gravura_2" } },
    },
  ]);
  expect((await motor.visao()).pendencias.filter((p) => p.estado !== "recebido")).toEqual([]);
});

it("tirar a foto sem internet leva à gravura 1, e a foto própria deixa de ser oferecida", async () => {
  const { dados, apagar } = capaNoMac();
  await expect(apagar()).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  expect(await dados.consultar("capaDoPainel")).toMatchObject({
    cover: PAISAGEM,
    choice: "gravura_1",
    photo: null,
    photo_available: false,
  });
});

it("com algo da imagem por sair, o próximo pedido entra atrás, mesmo com a internet de volta", async () => {
  const { motor, rede, saidas, escolher, apagar } = capaNoMac();
  await expect(escolher("foto_propria", "gravura_2")).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  rede.fora = false;
  await expect(apagar()).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  await motor.sincronizar();
  expect(saidas).toEqual(["escolherCapaDoPainel", "apagarFotoDaCapa"]);
});

it("o envio da foto, que vai direto, espera o que estava na fila", async () => {
  const { rede, saidas, escolher, mudar } = capaNoMac();
  await expect(escolher("foto_propria", "gravura_2")).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  rede.fora = false;
  await mudar("alterarCapaDoPainel", { cover: { seen: PAISAGEM, next: AFOTO } });
  expect(saidas).toEqual(["escolherCapaDoPainel", "direto:alterarCapaDoPainel"]);
});

it("a escolha recusada vale a da conta, sem pergunta em Envio deste Mac", async () => {
  const { dados, motor, rede, servico, escolher } = capaNoMac({ resultado: "conflict" });
  await expect(escolher("foto_propria", "gravura_2")).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  rede.fora = false;
  await motor.sincronizar();
  expect((await motor.visao()).pendencias).toMatchObject([{ estado: "conflito" }]);
  expect(await dados.consultar("capaDoPainel")).toEqual(servico.resposta);
  expect((await motor.visao()).pendencias).toEqual([]);
});

it("a miniatura guardada não desfaz a escolha deste Mac", async () => {
  const { dados, rede, servico } = capaNoMac({ escolha: "sem_imagem" });
  // O Mac ainda não percebeu que está sem internet: a ponte responde com a miniatura.
  rede.fora = false;
  servico.resposta = { id: CONTA, version: 1, cover: AFOTO };
  expect(await dados.consultar("capaDoPainel")).toMatchObject({
    cover: PAISAGEM,
    choice: "sem_imagem",
    photo: AFOTO,
  });
});

it("com internet e algo por sair, mostra o deste Mac e guarda o que só o serviço sabe", async () => {
  const { dados, rede, servico, escolher } = capaNoMac();
  await expect(escolher("foto_propria", "gravura_2")).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  rede.fora = false;
  servico.resposta = {
    id: CONTA,
    version: 1,
    cover: AFOTO,
    choice: "foto_propria",
    photo: AFOTO,
    photo_available: false,
  };
  expect(await dados.consultar("capaDoPainel")).toMatchObject({
    choice: "gravura_2",
    photo_available: false,
  });
});
