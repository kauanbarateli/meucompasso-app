import { describe, expect, test } from "vitest";
import {
  cenario,
  criarTarefa,
  editar,
  enviarAMinha,
  excluir,
  motorCom,
  titulosNoServidor,
} from "./apoio.ts";

describe("nada é apagado sem a pessoa ter visto", () => {
  test("a edição própria sem resposta não esconde a mudança alheia de uma exclusão", async () => {
    const { servidor, aparelho } = cenario();
    const mac = aparelho("conta-a");
    const web = aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "Original");
    await mac.motor.sincronizar();

    await editar(mac, tarefa, { title: "Do Mac" });
    mac.rede.perderEnvios = 1;
    await mac.motor.sincronizar();
    await web.motor.sincronizar();
    await editar(web, tarefa, { title: "Da web" });
    await web.motor.sincronizar();
    // O Mac recebe a mudança da web, mas a própria edição pendente continua por cima.
    mac.rede.perderEnvios = 1;
    await mac.motor.sincronizar();
    await excluir(mac, tarefa);
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Da web"]);
    expect((await mac.motor.visao()).pendencias).toMatchObject([{ estado: "conflito" }]);
  });

  test("a cópia mais nova vale mais que o que já foi confirmado", async () => {
    const mundo = cenario({ tamanhoDaPagina: 1 });
    const web = mundo.aparelho("conta-a");
    let paginas = Number.POSITIVE_INFINITY;
    const mac = motorCom(mundo, (direto) => ({
      enviar: async (pedido) => {
        const resposta = await direto.enviar(pedido);
        paginas = 0;
        return resposta;
      },
      receber: async (pedido) => {
        if (paginas-- <= 0) throw new Error("sem rede");
        return direto.receber(pedido);
      },
    }));
    const tarefa = await criarTarefa(web, "Original");
    await web.motor.sincronizar();
    paginas = Number.POSITIVE_INFINITY;
    await mac.sincronizar();
    await editar(mac, tarefa, { title: "Do Mac" });
    // O recibo chega e a busca seguinte não: a edição fica como recebida.
    await mac.sincronizar();
    await web.motor.sincronizar();
    await editar(web, tarefa, { title: "Da web" });
    await criarTarefa(web, "Outra");
    await web.motor.sincronizar();
    // Entra o registro com as duas edições, e a rede cai antes do fim do diário.
    paginas = 1;
    await mac.sincronizar();

    expect((await mac.visao()).registros.map((r) => r.fields.title)).toEqual(["Da web"]);
  });

  test("exclusão feita no meio da recarga depois de restaurar pede conferência", async () => {
    const mundo = cenario({ tamanhoDaPagina: 1 });
    const web = mundo.aparelho("conta-a");
    const primeira = await criarTarefa(web, "T1");
    await criarTarefa(web, "T2");
    await web.motor.sincronizar();
    const copia = mundo.servidor.copiar();
    await editar(web, primeira, { title: "Vista pelo Mac" });
    await web.motor.sincronizar();

    let paginas = Number.POSITIVE_INFINITY;
    const mac = motorCom(mundo, (direto) => ({
      receber: async (pedido) => {
        if (paginas-- <= 0) throw new Error("sem rede");
        return direto.receber(pedido);
      },
    }));
    await mac.sincronizar();
    mundo.servidor.restaurar(copia);
    web.reiniciar();
    await web.motor.sincronizar();
    await editar(web, primeira, { title: "Nunca vista pelo Mac" });
    await web.motor.sincronizar();

    // O Mac descobre a época nova e a rede cai no meio da recarga.
    paginas = 2;
    await mac.sincronizar();
    await excluir(mac, primeira);
    paginas = Number.POSITIVE_INFINITY;
    await mac.sincronizar();

    expect(titulosNoServidor(mundo.servidor, "conta-a")).toContain("Nunca vista pelo Mac");
    expect((await mac.visao()).pendencias).toMatchObject([{ estado: "conferir" }]);
  });

  test("restauração entre a busca e o envio não deixa a exclusão passar", async () => {
    const mundo = cenario();
    const web = mundo.aparelho("conta-a");
    const tarefa = await criarTarefa(web, "T1");
    await web.motor.sincronizar();
    const copia = mundo.servidor.copiar();
    await editar(web, tarefa, { title: "Vista pelo Mac" });
    await web.motor.sincronizar();

    let restaurarAntesDeEnviar = false;
    const mac = motorCom(mundo, (direto) => ({
      enviar: async (pedido) => {
        if (restaurarAntesDeEnviar) {
          restaurarAntesDeEnviar = false;
          mundo.servidor.restaurar(copia);
          web.reiniciar();
          await web.motor.sincronizar();
          await editar(web, tarefa, { title: "Nunca vista pelo Mac" });
          await web.motor.sincronizar();
        }
        return direto.enviar(pedido);
      },
    }));
    await mac.sincronizar();
    await excluir(mac, tarefa);
    restaurarAntesDeEnviar = true;
    await mac.sincronizar();
    await mac.sincronizar();

    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Nunca vista pelo Mac"]);
    expect((await mac.visao()).pendencias).toMatchObject([{ estado: "conferir" }]);
  });

  test("a escolha de enviar uma exclusão guardada não apaga o que a tela escondia", async () => {
    const { servidor, aparelho } = cenario();
    const mac = aparelho("conta-a");
    const web = aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "Original");
    await mac.motor.sincronizar();

    await editar(mac, tarefa, { title: "Do Mac" });
    mac.rede.perderEnvios = 1;
    await mac.motor.sincronizar();
    await excluir(mac, tarefa);
    await web.motor.sincronizar();
    await editar(web, tarefa, { title: "Da web" });
    await web.motor.sincronizar();
    servidor.restaurar(servidor.copiar());
    // A época nova segura a exclusão, e a edição continua sem resposta.
    mac.rede.perderEnvios = 1;
    await mac.motor.sincronizar();
    expect(await mac.titulos()).toEqual([]);

    await enviarAMinha(mac, tarefa);
    await mac.motor.sincronizar();

    // A edição em que ela se apoia partiu de antes da restauração: a exclusão é segurada no
    // aparelho, sem contar com o servidor para reconhecer a versão repetida.
    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Da web"]);
    expect((await mac.motor.visao()).pendencias).toMatchObject([{ estado: "conferir" }]);

    // Confirmada de novo, com a anterior já resolvida, sai sobre o que o cartão mostra.
    await enviarAMinha(mac, tarefa);
    await mac.motor.sincronizar();
    expect(titulosNoServidor(servidor, "conta-a")).toEqual([]);
    expect((await mac.motor.visao()).pendencias).toEqual([]);
  });
});
