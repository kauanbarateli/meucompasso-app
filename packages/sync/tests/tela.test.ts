/**
 * O visto é o da tela. O formulário abre com um texto, a busca automática traz outro e a
 * pessoa salva: o que ela não viu não pode ser coberto.
 */
import { armazemEmMemoria } from "@app/sync/memoria";
import { describe, expect, test } from "vitest";
import {
  cenario,
  criarTarefa,
  editar,
  enviarAMinha,
  excluir,
  motorCom,
  outroLado,
  tela,
  titulosNoServidor,
} from "./apoio.ts";

async function telaAberta() {
  const mundo = cenario();
  const mac = mundo.aparelho("conta-a");
  const web = mundo.aparelho("conta-a");
  const tarefa = await criarTarefa(mac, "Original");
  await mac.motor.sincronizar();
  await web.motor.sincronizar();
  const naTela = await tela(mac.motor, tarefa);
  await editar(web, tarefa, { title: "Texto longo escrito na web" });
  await web.motor.sincronizar();
  // A busca automática, com o formulário ainda aberto.
  await mac.motor.sincronizar();
  return { ...mundo, mac, web, tarefa, naTela };
}

describe("o que a tela mostrava", () => {
  test("salvar o formulário aberto antes da busca vira conflito", async () => {
    const { servidor, mac, tarefa, naTela } = await telaAberta();
    await editar(mac, tarefa, { title: "Original revisado" }, naTela);
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Texto longo escrito na web"]);
    expect((await mac.motor.visao()).pendencias).toMatchObject([
      { estado: "conflito", changes: { title: { next: "Original revisado" } } },
    ]);
  });

  test("o campo que a pessoa não mexeu não sai, mesmo com a tela velha", async () => {
    const { servidor, mac, tarefa, naTela } = await telaAberta();
    // O formulário manda todos os campos, com o título antigo entre eles.
    await editar(mac, tarefa, { title: "Original", description: "Nova" }, naTela);
    await mac.motor.sincronizar();

    expect(servidor.registros("conta-a")).toMatchObject([
      { fields: { title: "Texto longo escrito na web", description: "Nova" } },
    ]);
  });

  test("confirmar a exclusão numa janela aberta antes da busca vira conflito", async () => {
    const { servidor, mac, tarefa, naTela } = await telaAberta();
    await excluir(mac, tarefa, naTela);
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Texto longo escrito na web"]);
    expect((await mac.motor.visao()).pendencias).toMatchObject([{ estado: "conflito" }]);
  });

  test("escolher a minha cobre só o que o cartão mostrou", async () => {
    const { servidor, mac, web, tarefa } = await telaAberta();
    await editar(mac, tarefa, { title: "Do Mac" });
    await editar(web, tarefa, { title: "Web 2" });
    await web.motor.sincronizar();
    await mac.motor.sincronizar();
    const cartao = await outroLado(mac.motor, tarefa);
    expect(cartao?.fields.title).toBe("Web 2");

    await editar(web, tarefa, { title: "Web 3, nunca mostrada" });
    await web.motor.sincronizar();
    await mac.motor.sincronizar();
    await mac.motor.resolver(tarefa, { tipo: "enviar", visto: cartao });
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Web 3, nunca mostrada"]);
    expect((await mac.motor.visao()).pendencias).toMatchObject([
      { estado: "conflito", changes: { title: { next: "Do Mac" } } },
    ]);
  });

  test("salvar depois de a própria edição já ter chegado não é conflito", async () => {
    const { servidor, aparelho } = cenario();
    const mac = aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "Original");
    // A tela abre com a criação ainda na fila, e a sincronização passa por baixo.
    const naTela = await tela(mac.motor, tarefa);
    await mac.motor.sincronizar();
    await editar(mac, tarefa, { title: "Depois" }, naTela);
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Depois"]);
    await excluir(mac, tarefa);
    await mac.motor.sincronizar();
    expect((await mac.motor.visao()).pendencias).toEqual([]);
  });

  test("salvar um registro excluído em outro lugar guarda o texto como rascunho", async () => {
    const { mac, web, tarefa, naTela } = await telaAberta();
    await excluir(web, tarefa);
    await web.motor.sincronizar();
    await mac.motor.sincronizar();

    await editar(mac, tarefa, { description: "Escrito na tela aberta" }, naTela);

    const visao = await mac.motor.visao();
    expect(visao.registros).toEqual([]);
    expect(visao.pendencias).toMatchObject([
      { estado: "rascunho", changes: { description: { next: "Escrito na tela aberta" } } },
    ]);
  });

  test("sem o que a tela mostrava, o motor recusa", async () => {
    const { mac, tarefa } = await telaAberta();
    for (const command of ["editarTarefa", "excluirTarefa"]) {
      await expect(
        mac.motor.registrar({ command, entityId: tarefa, changes: { title: "X" } }),
      ).rejects.toThrow("tela");
    }
    await editar(mac, tarefa, { title: "Do Mac" });
    await mac.motor.sincronizar();
    expect((await mac.motor.visao()).pendencias).toEqual([]);
  });

  test("escolher sem dizer o que o cartão mostrava é recusado", async () => {
    const { mac, web, tarefa } = await telaAberta();
    await editar(web, tarefa, { title: "Web 2" });
    await web.motor.sincronizar();
    await editar(mac, tarefa, { title: "Do Mac" });
    await mac.motor.sincronizar();

    await expect(mac.motor.resolver(tarefa, { tipo: "enviar" } as never)).rejects.toThrow("tela");
    await expect(mac.motor.resolver(tarefa, { tipo: "enviar", visto: null })).rejects.toThrow(
      "mudou",
    );
    await enviarAMinha(mac, tarefa);
    await mac.motor.sincronizar();
    expect((await mac.motor.visao()).pendencias).toEqual([]);
  });
});

describe("o outro lado do cartão", () => {
  test("mostra o que o servidor tem, e não o que ainda não saiu do aparelho", async () => {
    const mundo = cenario();
    const web = mundo.aparelho("conta-a");
    const tarefa = await criarTarefa(web, "Base");
    await web.motor.sincronizar();
    let semEnvio = false;
    const mac = motorCom(
      mundo,
      (direto) => ({
        enviar: (pedido) =>
          semEnvio ? Promise.reject(new Error("sem rede")) : direto.enviar(pedido),
      }),
      { armazem: armazemEmMemoria("conta-a") },
    );
    await mac.sincronizar();
    await editar(web, tarefa, { title: "Do outro lado" });
    await web.motor.sincronizar();
    await mac.sincronizar();

    semEnvio = true;
    await editar(mac, tarefa, { title: "Ainda só no Mac" });
    await excluir(mac, tarefa);
    // Época nova: a exclusão pede conferência e a edição continua na fila.
    mundo.servidor.restaurar(mundo.servidor.copiar());
    await mac.sincronizar();

    const { pendencias } = await mac.visao();
    const presa = pendencias.find((p) => p.estado === "conferir");
    expect(presa?.atual?.fields.title).toBe("Do outro lado");
  });
});

describe("tela antiga no meio da fila", () => {
  test("a edição feita nela não deixa a exclusão pular a mudança do meio", async () => {
    const { aparelho, servidor } = cenario();
    const mac = aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "Original");
    await mac.motor.sincronizar();

    await editar(mac, tarefa, { description: "primeira" });
    const antiga = await tela(mac.motor, tarefa);
    // Recusado pela regra: o servidor continua com o título de antes.
    await editar(mac, tarefa, { title: "x".repeat(201) });
    await editar(mac, tarefa, { description: "segunda" }, antiga);
    await excluir(mac, tarefa);
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Original"]);
    const { pendencias } = await mac.motor.visao();
    expect(pendencias.map((p) => p.estado)).toEqual(["corrigir", "conflito", "conflito"]);
  });
});
