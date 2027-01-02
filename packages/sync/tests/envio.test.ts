import { describe, expect, test } from "vitest";
import {
  cenario,
  criarTarefa,
  DIA,
  editar,
  enviarAMinha,
  excluir,
  titulosNoServidor,
} from "./apoio.ts";

describe("envio e recibo", () => {
  test("tarefa criada sem internet chega uma vez quando a rede volta", async () => {
    const { servidor, aparelho } = cenario();
    const mac = aparelho("conta-a");
    mac.rede.fora = true;
    await criarTarefa(mac, "Enviar proposta");

    expect(await mac.motor.sincronizar()).toEqual({ situacao: "sem_rede" });
    expect(await mac.titulos()).toEqual(["Enviar proposta"]);
    expect(titulosNoServidor(servidor, "conta-a")).toEqual([]);

    mac.rede.fora = false;
    expect(await mac.motor.sincronizar()).toEqual({ situacao: "em_dia" });
    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Enviar proposta"]);
    expect((await mac.motor.visao()).pendencias).toEqual([]);
  });

  test("resposta perdida e reinício: o servidor devolve o recibo original e há um efeito", async () => {
    const { servidor, aparelho } = cenario();
    const mac = aparelho("conta-a");
    await mac.motor.sincronizar();
    await criarTarefa(mac, "Enviar proposta");
    const operacao = (await mac.motor.visao()).pendencias[0]?.operationId ?? "";

    mac.rede.perderEnvios = 1;
    expect(await mac.motor.sincronizar()).toEqual({ situacao: "sem_rede" });
    const primeiro = servidor.recibo("conta-a", operacao);
    expect(primeiro).toMatchObject({ result: "applied" });
    expect((await mac.motor.visao()).pendencias).toMatchObject([{ estado: "pendente" }]);

    mac.reiniciar();
    await mac.motor.sincronizar();

    expect(servidor.recibo("conta-a", operacao)).toEqual(primeiro);
    expect(servidor.efeitos("conta-a")).toEqual([operacao]);
    expect((await mac.motor.visao()).pendencias).toEqual([]);
  });

  test("duas edições seguidas do mesmo título, sem internet, não viram conflito", async () => {
    const { servidor, aparelho } = cenario();
    const mac = aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "Proposta");
    await mac.motor.sincronizar();

    mac.rede.fora = true;
    await editar(mac, tarefa, { title: "Enviar proposta" });
    await editar(mac, tarefa, { title: "Enviar a proposta" });
    mac.rede.fora = false;
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Enviar a proposta"]);
    expect((await mac.motor.visao()).pendencias).toEqual([]);
  });

  test("criar e editar antes do primeiro envio", async () => {
    const { servidor, aparelho } = cenario();
    const mac = aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "Proposta");
    await editar(mac, tarefa, { title: "Enviar proposta" });
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Enviar proposta"]);
  });
});

describe("dois clientes", () => {
  async function doisClientes(opcoes?: { desvio: number }) {
    const mundo = cenario();
    const mac = mundo.aparelho("conta-a", opcoes);
    const web = mundo.aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "Proposta");
    await mac.motor.sincronizar();
    await web.motor.sincronizar();
    return { ...mundo, mac, web, tarefa };
  }

  test("campos diferentes se combinam", async () => {
    const { mac, web, tarefa } = await doisClientes();
    await editar(mac, tarefa, { title: "Enviar proposta" });
    await editar(web, tarefa, { description: "feita" });
    await web.motor.sincronizar();
    await mac.motor.sincronizar();
    await web.motor.sincronizar();

    for (const cliente of [mac, web]) {
      expect((await cliente.motor.visao()).registros).toMatchObject([
        { fields: { title: "Enviar proposta", description: "feita" }, situacao: "em_dia" },
      ]);
    }
  });

  test("o mesmo campo vira conflito, nada é gravado e a escolha vira comando novo", async () => {
    const { servidor, mac, web, tarefa } = await doisClientes();
    await editar(web, tarefa, { title: "Da web" });
    await web.motor.sincronizar();
    await editar(mac, tarefa, { title: "Do Mac" });
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Da web"]);
    expect((await mac.motor.visao()).pendencias).toMatchObject([
      {
        estado: "conflito",
        changes: { title: { next: "Do Mac" } },
        recibo: { result: "conflict", conflicts: [{ field: "title", current: "Da web" }] },
      },
    ]);

    await enviarAMinha(mac, tarefa);
    await mac.motor.sincronizar();
    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Do Mac"]);
    expect((await mac.motor.visao()).pendencias).toEqual([]);
  });

  test("a edição apoiada em uma que virou conflito não é aplicada e espera a escolha", async () => {
    const { servidor, mac, web, tarefa } = await doisClientes();
    await editar(web, tarefa, { title: "Da web" });
    await web.motor.sincronizar();
    await editar(mac, tarefa, { title: "Do Mac" });
    await editar(mac, tarefa, { description: "feita" });
    await mac.motor.sincronizar();

    expect(servidor.registros("conta-a")).toMatchObject([{ fields: { description: "" } }]);
    expect((await mac.motor.visao()).pendencias).toMatchObject([
      { estado: "conflito", recibo: { result: "conflict", code: null } },
      {
        estado: "conflito",
        recibo: { result: "conflict", code: "operacao_anterior_sem_efeito" },
      },
    ]);

    await mac.motor.resolver(tarefa, { tipo: "descartar" });
    await mac.motor.sincronizar();
    expect((await mac.motor.visao()).pendencias).toEqual([]);
    expect(await mac.titulos()).toEqual(["Da web"]);
  });

  test.each([-400 * DIA, 0, 400 * DIA])(
    "a versão decide: relógio do cliente desviado em %i ms não muda o resultado",
    async (desvio) => {
      const { servidor, mac, web, tarefa } = await doisClientes({ desvio });
      await editar(web, tarefa, { title: "Da web" });
      await web.motor.sincronizar();
      await editar(mac, tarefa, { title: "Do Mac" });
      await mac.motor.sincronizar();

      expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Da web"]);
      expect((await mac.motor.visao()).pendencias).toMatchObject([{ estado: "conflito" }]);
    },
  );

  test("excluir o que mudou em outro lugar vira conflito", async () => {
    const { servidor, mac, web, tarefa } = await doisClientes();
    await editar(web, tarefa, { title: "Da web" });
    await web.motor.sincronizar();
    await excluir(mac, tarefa);
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Da web"]);
    expect((await mac.motor.visao()).pendencias).toMatchObject([{ estado: "conflito" }]);
  });

  test("excluir depois de uma edição própria que se juntou a uma mudança não vista é conflito", async () => {
    const { servidor, mac, web, tarefa } = await doisClientes();
    await editar(web, tarefa, { description: "feita" });
    await web.motor.sincronizar();
    await editar(mac, tarefa, { title: "Do Mac" });
    await excluir(mac, tarefa);
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Do Mac"]);
    expect((await mac.motor.visao()).pendencias).toMatchObject([{ estado: "conflito" }]);
  });

  test("editar e excluir em sequência, sozinho, não é conflito", async () => {
    const { servidor, mac, tarefa } = await doisClientes();
    await editar(mac, tarefa, { title: "Enviar proposta" });
    await excluir(mac, tarefa);
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual([]);
    expect((await mac.motor.visao()).pendencias).toEqual([]);
  });

  test("exclusão remota com edição pendente vira rascunho, que só sai por escolha", async () => {
    const { mac, web, tarefa } = await doisClientes();
    await excluir(web, tarefa);
    await web.motor.sincronizar();
    await editar(mac, tarefa, { title: "Texto que não pode sumir" });
    await mac.motor.sincronizar();
    await mac.motor.sincronizar();
    mac.reiniciar();

    const visao = await mac.motor.visao();
    expect(visao.registros).toEqual([]);
    expect(visao.pendencias).toMatchObject([
      { estado: "rascunho", changes: { title: { next: "Texto que não pode sumir" } } },
    ]);

    await mac.motor.resolver(tarefa, { tipo: "descartar" });
    expect((await mac.motor.visao()).pendencias).toEqual([]);
  });

  test("a regra recusa: o texto fica para correção", async () => {
    const { servidor, mac, tarefa } = await doisClientes();
    const longo = "x".repeat(201);
    await editar(mac, tarefa, { title: longo });
    await mac.motor.sincronizar();

    expect((await mac.motor.visao()).pendencias).toMatchObject([
      { estado: "corrigir", changes: { title: { next: longo } } },
    ]);
    await enviarAMinha(mac, tarefa, { title: "Curto" });
    await mac.motor.sincronizar();
    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Curto"]);
  });
});
