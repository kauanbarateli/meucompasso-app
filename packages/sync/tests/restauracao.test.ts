/** O servidor volta a um ponto anterior com o cliente ainda esperando ver o efeito. */
import { armazemEmMemoria } from "@app/sync/memoria";
import { describe, expect, test } from "vitest";
import {
  type Cenario,
  cenario,
  criarTarefa,
  editar,
  enviarAMinha,
  excluir,
  motorCom,
  tarefaNova,
  tela,
  titulosNoServidor,
} from "./apoio.ts";

/** Um Mac que recebe o recibo e perde a rede antes de ver o efeito na cópia. */
function macComReciboSemCopia(mundo: Cenario) {
  const armazem = armazemEmMemoria("conta-a");
  const rede = { cairDepoisDoRecibo: false, fora: false };
  const motor = motorCom(
    mundo,
    (direto) => ({
      enviar: async (pedido) => {
        const resposta = await direto.enviar(pedido);
        rede.fora = rede.cairDepoisDoRecibo;
        return resposta;
      },
      receber: async (pedido) => {
        if (rede.fora) throw new Error("sem rede");
        return direto.receber(pedido);
      },
    }),
    { armazem },
  );
  const voltar = () => {
    rede.fora = false;
    rede.cairDepoisDoRecibo = false;
  };
  return { motor, rede, voltar };
}

describe("confirmado que a restauração apagou", () => {
  test.each(["criação", "edição"])("%s: volta a pendente e sai de novo", async (tipo) => {
    const mundo = cenario();
    const mac = macComReciboSemCopia(mundo);
    let tarefa = "";
    if (tipo === "edição") {
      tarefa = (
        await mac.motor.registrar({
          command: "criarTarefa",
          changes: tarefaNova("Base"),
        })
      ).entityId;
    }
    await mac.motor.sincronizar();
    const copia = mundo.servidor.copiar();

    mac.rede.cairDepoisDoRecibo = true;
    if (tipo === "edição") await editar(mac.motor, tarefa, { title: "Meu texto" });
    else await mac.motor.registrar({ command: "criarTarefa", changes: tarefaNova("Meu texto") });
    await mac.motor.sincronizar();
    const [antes] = (await mac.motor.visao()).pendencias;
    expect(antes?.estado).toBe("recebido");

    mundo.servidor.restaurar(copia);
    mac.voltar();
    await mac.motor.sincronizar();

    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Meu texto"]);
    expect((await mac.motor.visao()).pendencias).toEqual([]);
    // A mesma operação, e não uma nova.
    expect(mundo.servidor.efeitos("conta-a")).toContain(antes?.operationId);
  });

  test("exclusão: pede conferência em vez de sumir da fila", async () => {
    const mundo = cenario();
    const mac = macComReciboSemCopia(mundo);
    const { entityId } = await mac.motor.registrar({
      command: "criarTarefa",
      changes: tarefaNova("Base"),
    });
    await mac.motor.sincronizar();
    const copia = mundo.servidor.copiar();
    mac.rede.cairDepoisDoRecibo = true;
    await excluir(mac.motor, entityId);
    await mac.motor.sincronizar();

    mundo.servidor.restaurar(copia);
    mac.voltar();
    await mac.motor.sincronizar();

    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Base"]);
    expect((await mac.motor.visao()).pendencias).toMatchObject([{ estado: "conferir" }]);
  });

  test("com o recibo dentro do ponto restaurado, o reenvio não repete o efeito", async () => {
    const mundo = cenario();
    const mac = macComReciboSemCopia(mundo);
    mac.rede.cairDepoisDoRecibo = true;
    await mac.motor.registrar({ command: "criarTarefa", changes: tarefaNova("Meu texto") });
    await mac.motor.sincronizar();
    mundo.servidor.restaurar(mundo.servidor.copiar());
    mac.voltar();
    await mac.motor.sincronizar();

    expect(mundo.servidor.efeitos("conta-a")).toHaveLength(1);
    expect((await mac.motor.visao()).pendencias).toEqual([]);
  });

  test("recibo que chega de antes da restauração, depois de descoberta a época nova, não vale", async () => {
    const mundo = cenario();
    const armazem = armazemEmMemoria("conta-a");
    let soltar: (() => void) | null = null;
    const antigo = motorCom(
      mundo,
      (direto) => ({
        enviar: async (pedido) => {
          const resposta = await direto.enviar(pedido);
          // Só o primeiro envio fica preso.
          if (!soltar) {
            await new Promise<void>((pronto) => {
              soltar = pronto;
            });
          }
          return resposta;
        },
      }),
      { armazem },
    );
    const web = mundo.aparelho("conta-a");
    await criarTarefa(web, "Base");
    await web.motor.sincronizar();
    await antigo.sincronizar();
    const copia = mundo.servidor.copiar();
    await antigo.registrar({ command: "criarTarefa", changes: tarefaNova("Meu texto") });
    const voo = antigo.sincronizar();
    while (!soltar) await new Promise((pronto) => setImmediate(pronto));

    mundo.servidor.restaurar(copia);
    const novo = motorCom(mundo, () => ({ enviar: () => Promise.reject(new Error("rede")) }), {
      armazem,
    });
    await novo.sincronizar();
    (soltar as () => void)();
    await voo;

    expect((await novo.visao()).pendencias).toMatchObject([{ estado: "pendente" }]);
    await antigo.sincronizar();
    await antigo.sincronizar();
  });
});

describe("o limite que fica", () => {
  // A página foi calculada antes de o servidor voltar e chega depois. Para o aparelho, é o mesmo
  // que ter recebido antes: ele não tem como saber da restauração. O texto se perde com ela, como
  // tudo o que foi visto depois da cópia de segurança. Sementes 30, 1646, 1756 e 1861 do ensaio
  // da revisão contam esta história.
  test("página pedida antes e entregue depois aposenta o recebido", async () => {
    const mundo = cenario();
    const armazem = armazemEmMemoria("conta-a");
    let soltar: (() => void) | null = null;
    const motor = motorCom(
      mundo,
      (direto) => ({
        receber: async (pedido) => {
          const resposta = await direto.receber(pedido);
          // Só a página que já traz o efeito fica presa.
          if (mundo.servidor.efeitos("conta-a").length > 0 && !soltar) {
            await new Promise<void>((pronto) => {
              soltar = pronto;
            });
          }
          return resposta;
        },
      }),
      { armazem },
    );
    await motor.sincronizar();
    const copia = mundo.servidor.copiar();
    await motor.registrar({ command: "criarTarefa", changes: tarefaNova("Meu texto") });
    const voo = motor.sincronizar();
    while (!soltar) await new Promise((pronto) => setImmediate(pronto));

    mundo.servidor.restaurar(copia);
    (soltar as () => void)();
    await voo;
    expect((await motor.visao()).pendencias).toEqual([]);

    await motor.sincronizar();
    expect((await motor.visao()).registros).toEqual([]);
    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual([]);
  });
});

describe("tela aberta antes da restauração", () => {
  test.each([
    ["antes de o Mac descobrir", false],
    ["depois de o Mac recarregar", true],
  ])("confirmar a exclusão %s não apaga o que não foi visto", async (_quando, recarrega) => {
    const mundo = cenario();
    const web = mundo.aparelho("conta-a");
    const tarefa = await criarTarefa(web, "Base");
    await web.motor.sincronizar();
    const copia = mundo.servidor.copiar();
    await editar(web, tarefa, { title: "Vista pelo Mac" });
    await web.motor.sincronizar();
    const mac = mundo.aparelho("conta-a");
    await mac.motor.sincronizar();
    const naTela = await tela(mac.motor, tarefa);

    mundo.servidor.restaurar(copia);
    web.reiniciar();
    await web.motor.sincronizar();
    await editar(web, tarefa, { title: "Nunca vista pelo Mac" });
    await web.motor.sincronizar();
    if (recarrega) await mac.motor.sincronizar();
    await excluir(mac, tarefa, naTela);
    await mac.motor.sincronizar();

    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Nunca vista pelo Mac"]);
    expect((await mac.motor.visao()).pendencias).toMatchObject([{ estado: "conferir" }]);
  });
});

describe("versão que se repete depois da restauração", () => {
  // A edição parte da versão 2 de antes. Restaurado o servidor, a versão 2 é outra, e ele
  // conclui que a edição partiu do que a pessoa via.
  test("exclusão apoiada em edição de antes pede conferência", async () => {
    const mundo = cenario();
    const web = mundo.aparelho("conta-a");
    const tarefa = await criarTarefa(web, "Base");
    await web.motor.sincronizar();
    const copia = mundo.servidor.copiar();
    await editar(web, tarefa, { description: "antes de restaurar" });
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
    semEnvio = true;
    await editar(mac, tarefa, { due_on: "2026-05-01" });

    mundo.servidor.restaurar(copia);
    await mac.sincronizar();
    web.reiniciar();
    await web.motor.sincronizar();
    await editar(web, tarefa, { title: "Nunca visto pelo Mac" });
    await web.motor.sincronizar();
    await excluir(mac, tarefa);
    semEnvio = false;
    await mac.sincronizar();

    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Nunca visto pelo Mac"]);
    expect((await mac.visao()).pendencias).toMatchObject([{ estado: "conferir" }]);

    // Conferida sobre o que a tela mostra agora, a exclusão sai.
    await enviarAMinha(mac, tarefa);
    await mac.sincronizar();
    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual([]);
    expect((await mac.visao()).pendencias).toEqual([]);
  });
});

describe("formulário com edição de antes já confirmada", () => {
  test("a exclusão dele não apaga o que não mostrava", async () => {
    const mundo = cenario();
    const web = mundo.aparelho("conta-a");
    const tarefa = await criarTarefa(web, "Base");
    await web.motor.sincronizar();
    const copia = mundo.servidor.copiar();
    await editar(web, tarefa, { description: "antes de restaurar" });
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
    semEnvio = true;
    await editar(mac, tarefa, { due_on: "2026-05-01" });
    mundo.servidor.restaurar(copia);
    await mac.sincronizar();

    // Aberto antes de o Mac buscar o título que a web escreveu depois.
    web.reiniciar();
    await web.motor.sincronizar();
    await editar(web, tarefa, { title: "Nunca visto pelo Mac" });
    await web.motor.sincronizar();
    const formulario = await tela(mac, tarefa);
    semEnvio = false;
    await mac.sincronizar();
    await excluir(mac, tarefa, formulario);
    await mac.sincronizar();

    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Nunca visto pelo Mac"]);
  });
});
