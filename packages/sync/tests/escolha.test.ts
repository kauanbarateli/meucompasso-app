/** O que uma escolha manda e tira, e o que fica na tela enquanto o servidor não é relido. */
import { armazemEmMemoria } from "@app/sync/memoria";
import type { Transporte } from "@app/sync/motor";
import { describe, expect, test } from "vitest";
import {
  type Aparelho,
  type Cenario,
  cenario,
  criarTarefa,
  DIA,
  editar,
  enviarAMinha,
  excluir,
  motorCom,
  outroLado,
  tarefaNova,
  tela,
  titulosNoServidor,
} from "./apoio.ts";

const noServidor = (mundo: Cenario) => mundo.servidor.registros("conta-a")[0]?.fields;
const filaDe = async ({ motor }: Aparelho) =>
  (await motor.visao()).pendencias.map(({ estado, changes }) => [
    estado,
    Object.fromEntries(Object.entries(changes).map(([campo, { next }]) => [campo, next])),
  ]);

/** Um porteiro: segura uma resposta até o teste mandar. */
function porta() {
  let abrir = () => {};
  const espera = new Promise<void>((pronto) => {
    abrir = pronto;
  });
  return { espera, abrir };
}
const assentar = () => new Promise<void>((pronto) => setImmediate(pronto));

/** Mac e web editam o mesmo título; o cartão do Mac fica aberto. */
async function cartaoAberto() {
  const mundo = cenario();
  const mac = mundo.aparelho("conta-a");
  const web = mundo.aparelho("conta-a");
  const tarefa = await criarTarefa(mac, "Original");
  await editar(mac, tarefa, { description: "d0" });
  await mac.motor.sincronizar();
  await web.motor.sincronizar();
  await editar(web, tarefa, { title: "Web" });
  await web.motor.sincronizar();
  await editar(mac, tarefa, { title: "Mac" });
  await mac.motor.sincronizar();
  const cartao = await outroLado(mac.motor, tarefa);
  const pelaWeb = async (description: string) => {
    await editar(web, tarefa, { description });
    await web.motor.sincronizar();
  };
  // A web mexe na descrição e o Mac busca, com o cartão ainda aberto.
  await pelaWeb("d1");
  await mac.motor.sincronizar();
  await mac.motor.resolver(tarefa, { tipo: "enviar", visto: cartao });
  return { mundo, mac, tarefa, pelaWeb };
}

describe("enviar por um cartão antigo manda só o que a pessoa escreveu", () => {
  test("a fila não leva a descrição que ela não tocou", async () => {
    const { mundo, mac } = await cartaoAberto();
    expect(await filaDe(mac)).toEqual([["pendente", { title: "Mac" }]]);
    await mac.motor.sincronizar();
    expect(noServidor(mundo)).toMatchObject({ title: "Mac", description: "d1" });
  });

  test("se a web voltar a d0 antes, d1 não é gravado por cima", async () => {
    const { mundo, mac, pelaWeb } = await cartaoAberto();
    await pelaWeb("d0");
    await mac.motor.sincronizar();
    expect(noServidor(mundo)).toMatchObject({ title: "Mac", description: "d0" });
  });

  test("se a web for a d2, não há conflito num campo que ela não tocou", async () => {
    const { mundo, mac, pelaWeb } = await cartaoAberto();
    await pelaWeb("d2");
    await mac.motor.sincronizar();
    expect(await filaDe(mac)).toEqual([]);
    expect(noServidor(mundo)).toMatchObject({ title: "Mac", description: "d2" });
  });

  test("o campo em branco no formulário de criação não apaga o que o servidor ganhou depois", async () => {
    const mundo = cenario();
    const mac = mundo.aparelho("conta-a");
    const web = mundo.aparelho("conta-a");
    await mac.motor.sincronizar();
    const tarefa = await criarTarefa(mac, "Criada");
    mac.rede.perderEnvios = 1;
    await mac.motor.sincronizar();
    mundo.relogio.avancar(61 * DIA);
    web.reiniciar();
    await web.motor.sincronizar();
    await editar(web, tarefa, { description: "Da web", due_on: "2026-05-09" });
    await web.motor.sincronizar();
    mac.reiniciar(mundo.servidor.abrirSessao("conta-a"));
    await mac.motor.sincronizar();
    await enviarAMinha(mac, tarefa, { title: "Corrigida" });
    await mac.motor.sincronizar();
    expect(noServidor(mundo)).toEqual({
      title: "Corrigida",
      description: "Da web",
      due_on: "2026-05-09",
    });
  });

  test("enviar leva tudo o que ela escreveu nas presas, e não só a última", async () => {
    const mundo = cenario();
    const mac = mundo.aparelho("conta-a");
    const web = mundo.aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "O");
    await mac.motor.sincronizar();
    await web.motor.sincronizar();
    await editar(web, tarefa, { title: "Web" });
    await web.motor.sincronizar();
    await editar(mac, tarefa, { title: "Mac" });
    await mac.motor.sincronizar();
    await editar(mac, tarefa, { description: "depois" });
    await enviarAMinha(mac, tarefa);
    await mac.motor.sincronizar();
    expect(noServidor(mundo)).toMatchObject({ title: "Mac", description: "depois" });
  });

  test("o prazo corrigido pela pessoa vai junto com o título", async () => {
    const mundo = cenario();
    const mac = mundo.aparelho("conta-a");
    const web = mundo.aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "O");
    await mac.motor.sincronizar();
    await web.motor.sincronizar();
    await editar(web, tarefa, { title: "Web" });
    await web.motor.sincronizar();
    await editar(mac, tarefa, { title: "Mac", due_on: "2026-04-01" });
    await mac.motor.sincronizar();
    await enviarAMinha(mac, tarefa);
    await mac.motor.sincronizar();
    expect(noServidor(mundo)).toMatchObject({ title: "Mac", due_on: "2026-04-01" });
  });
});

test("uma escolha parcial não autoriza sobrescrever outro campo mudado no serviço", async () => {
  const mundo = cenario();
  const mac = mundo.aparelho("conta-a");
  const web = mundo.aparelho("conta-a");
  const tarefa = await criarTarefa(mac, "Original");
  await mac.motor.sincronizar();
  await web.motor.sincronizar();
  await editar(mac, tarefa, { title: "Título do Mac" });
  await editar(mac, tarefa, { description: "Descrição do Mac" });
  await editar(web, tarefa, { title: "Título da web", description: "Descrição da web" });
  await web.motor.sincronizar();
  await mac.motor.sincronizar();
  const visto = await outroLado(mac.motor, tarefa);
  await mac.motor.resolver(tarefa, {
    tipo: "enviar",
    visto,
    correcoes: { title: "Título da web" },
  });
  await mac.motor.sincronizar();
  expect(noServidor(mundo)).toMatchObject({
    title: "Título da web",
    description: "Descrição da web",
  });
  expect(await filaDe(mac)).toContainEqual(["conflito", { description: "Descrição do Mac" }]);
});

describe("o que a pessoa não mexeu, nem viu, fica", () => {
  test("o formulário manda todos os campos e só o mexido sai", async () => {
    const mundo = cenario();
    const mac = mundo.aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "O");
    await mac.motor.sincronizar();
    const visto = await tela(mac.motor, tarefa);
    await editar(mac, tarefa, { ...visto.fields, title: "Outro" }, visto);
    expect(await filaDe(mac)).toEqual([["pendente", { title: "Outro" }]]);
  });

  test("salvar a tela antiga não cobre o título que ainda estava na fila", async () => {
    const mundo = cenario();
    const mac = mundo.aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "Primeiro");
    await mac.motor.sincronizar();
    const antiga = await tela(mac.motor, tarefa);
    await editar(mac, tarefa, { title: "Na fila" });
    await editar(mac, tarefa, { title: "Da tela antiga" }, antiga);
    await mac.motor.sincronizar();
    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Na fila"]);
    expect(await filaDe(mac)).toEqual([["conflito", { title: "Da tela antiga" }]]);
  });
});

/**
 * Duas edições saem juntas: a da descrição é aplicada e a do título conflita, porque a web
 * gravou entre a busca e o envio. A busca seguinte se perde.
 */
async function recebidoEPresa() {
  const mundo = cenario();
  const web = mundo.aparelho("conta-a");
  let semBusca = false;
  let pelaWeb = async () => {};
  const motor = motorCom(mundo, (direto) => ({
    enviar: async (pedido) => {
      await pelaWeb();
      const resposta = await direto.enviar(pedido);
      semBusca = true;
      return resposta;
    },
    receber: (pedido) =>
      semBusca ? Promise.reject(new Error("sem rede")) : direto.receber(pedido),
  }));
  const { entityId } = await motor.registrar({ command: "criarTarefa", changes: tarefaNova("O") });
  await motor.sincronizar();
  semBusca = false;
  await motor.sincronizar();
  await web.motor.sincronizar();
  pelaWeb = async () => {
    pelaWeb = async () => {};
    await editar(web, entityId, { title: "Web" });
    await web.motor.sincronizar();
  };
  await editar(motor, entityId, { description: "confirmada" });
  await editar(motor, entityId, { title: "Mac" });
  await motor.sincronizar();
  const estados = async () => (await motor.visao()).pendencias.map((p) => p.estado);
  const descricao = async () => (await motor.visao()).registros[0]?.fields.description;
  return { motor, entityId, estados, descricao };
}

describe("o confirmado continua na tela", () => {
  test("descartar não leva o que veio antes da pendência presa", async () => {
    const { motor, entityId, estados, descricao } = await recebidoEPresa();
    expect(await estados()).toEqual(["recebido", "conflito"]);
    await motor.resolver(entityId, { tipo: "descartar" });
    expect(await estados()).toEqual(["recebido"]);
    expect(await descricao()).toBe("confirmada");
  });

  test("o cartão mostra o valor que o recibo de conflito contou, antes da busca", async () => {
    const { motor, entityId } = await recebidoEPresa();
    expect((await outroLado(motor, entityId))?.fields).toMatchObject({
      title: "Web",
      description: "confirmada",
    });
  });

  test("uma exclusão confirmada não volta quando se descarta o que ficou preso antes", async () => {
    const mundo = cenario();
    let semBusca = false;
    const motor = motorCom(mundo, (direto) => ({
      enviar: async (pedido) => {
        const resposta = await direto.enviar(pedido);
        semBusca = true;
        return resposta;
      },
      receber: (pedido) =>
        semBusca ? Promise.reject(new Error("sem rede")) : direto.receber(pedido),
    }));
    const { entityId } = await motor.registrar({
      command: "criarTarefa",
      changes: tarefaNova("O"),
    });
    await motor.sincronizar();
    semBusca = false;
    await motor.sincronizar();
    await editar(motor, entityId, { description: "d" });
    const visto = await tela(motor, entityId);
    await editar(motor, entityId, { title: "x".repeat(201) });
    await excluir(motor, entityId, visto);
    await motor.sincronizar();
    const estados = async () => (await motor.visao()).pendencias.map((p) => p.estado);
    expect(await estados()).toEqual(["recebido", "corrigir", "recebido"]);
    await motor.resolver(entityId, { tipo: "descartar" });
    expect(await estados()).toEqual(["recebido", "recebido"]);
    expect((await motor.visao()).registros).toEqual([]);
  });

  test("a primeira página de várias não aposenta o que está numa das seguintes", async () => {
    const mundo = cenario({ tamanhoDaPagina: 1 });
    const web = mundo.aparelho("conta-a");
    let buscas = Number.POSITIVE_INFINITY;
    let antesDeChegar = async () => {};
    const motor = motorCom(mundo, (direto) => ({
      enviar: async (pedido) => {
        await antesDeChegar();
        return direto.enviar(pedido);
      },
      receber: (pedido) =>
        buscas-- > 0 ? direto.receber(pedido) : Promise.reject(new Error("sem rede")),
    }));
    const { entityId } = await motor.registrar({
      command: "criarTarefa",
      changes: tarefaNova("Minha"),
    });
    await motor.sincronizar();
    antesDeChegar = async () => {
      await criarTarefa(web, "Da web");
      await web.motor.sincronizar();
      // Depois do envio, só a primeira página chega.
      buscas = 1;
    };
    await editar(motor, entityId, { description: "confirmada" });
    await motor.sincronizar();
    const { pendencias, registros } = await motor.visao();
    expect(pendencias.map((p) => p.estado)).toEqual(["recebido"]);
    expect(registros.find((r) => r.entity_id === entityId)?.fields.description).toBe("confirmada");
  });

  test("a página pedida antes do recibo, e entregue depois, não aposenta o confirmado", async () => {
    const mundo = cenario();
    const armazem = armazemEmMemoria("conta-a");
    const envio = porta();
    const busca = porta();
    let semBusca = false;
    const novo = motorCom(
      mundo,
      (direto): Partial<Transporte> => ({
        enviar: async (pedido) => {
          await envio.espera;
          const resposta = await direto.enviar(pedido);
          semBusca = true;
          return resposta;
        },
        receber: (pedido) =>
          semBusca ? Promise.reject(new Error("sem rede")) : direto.receber(pedido),
      }),
      { armazem },
    );
    // A primeira carga é substituição; a que interessa é a busca incremental.
    await novo.sincronizar();
    // Um motor deixado para trás, com uma busca calculada antes do envio e ainda no caminho.
    const antigo = motorCom(
      mundo,
      (direto) => ({
        receber: async (pedido) => {
          const resposta = await direto.receber(pedido);
          await busca.espera;
          return resposta;
        },
      }),
      { armazem },
    );
    await novo.registrar({ command: "criarTarefa", changes: tarefaNova("Minha") });
    const enviando = novo.sincronizar();
    await assentar();
    const buscando = antigo.sincronizar();
    await assentar();
    envio.abrir();
    await enviando;
    busca.abrir();
    await buscando;
    const { registros } = await novo.visao();
    expect(registros.map((r) => r.fields.title)).toEqual(["Minha"]);
  });
});

describe("conflito numa edição não leva a exclusão que veio depois", () => {
  test("ela continua na fila, esperando a escolha", async () => {
    const mundo = cenario();
    const mac = mundo.aparelho("conta-a");
    const web = mundo.aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "O");
    await mac.motor.sincronizar();
    await web.motor.sincronizar();
    await editar(web, tarefa, { title: "Web" });
    await web.motor.sincronizar();
    mac.rede.fora = true;
    await editar(mac, tarefa, { title: "Mac" });
    await excluir(mac, tarefa);
    mac.rede.fora = false;
    await mac.motor.sincronizar();
    expect((await filaDe(mac)).map(([estado]) => estado)).toEqual(["conflito", "conflito"]);
  });
});
