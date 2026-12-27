/** Resposta que chega tarde ao motor anterior: A sai, B entra e A volta sobre o mesmo armazém. */
import { armazemEmMemoria } from "@app/sync/memoria";
import type { Armazem, Motor, Transporte } from "@app/sync/motor";
import { describe, expect, test } from "vitest";
import {
  type Cenario,
  cenario,
  criarTarefa,
  DIA,
  editar,
  excluir,
  motorCom,
  tarefaNova,
} from "./apoio.ts";

const assentar = async () => {
  for (let volta = 0; volta < 20; volta++) await new Promise((pronto) => setImmediate(pronto));
};

/** Um motor cuja resposta de número `qual` fica presa até o teste soltar. */
function motorComRespostaPresa(
  mundo: Cenario,
  armazem: Armazem,
  porta: keyof Omit<Transporte, "titular">,
  qual: number,
) {
  let soltar = () => {};
  let pedidos = 0;
  const motor = motorCom(
    mundo,
    (direto) => ({
      [porta]: async (pedido: never) => {
        const resposta = await (direto[porta] as (p: never) => Promise<never>)(pedido);
        if (++pedidos === qual) {
          await new Promise<void>((pronto) => {
            soltar = pronto;
          });
        }
        return resposta;
      },
    }),
    { armazem },
  );
  return { motor, soltar: () => soltar() };
}

const titulos = async (motor: Motor) =>
  (await motor.visao()).registros.map((r) => r.fields.title).sort();

async function comDuasNaWeb(tamanhoDaPagina = 500) {
  const mundo = cenario({ tamanhoDaPagina });
  const web = mundo.aparelho("conta-a");
  const primeira = await criarTarefa(web, "Versão 1");
  const segunda = await criarTarefa(web, "Vai ser excluída");
  await web.motor.sincronizar();
  return { ...mundo, web, primeira, segunda, armazem: armazemEmMemoria("conta-a") };
}

describe.each([
  ["sem encerrar o anterior", false],
  ["encerrando o anterior", true],
])("página atrasada, %s", (_nome, encerrar) => {
  test("não volta a cópia para trás", async () => {
    const mundo = await comDuasNaWeb();
    const { web, primeira, segunda, armazem } = mundo;
    const antigo = motorComRespostaPresa(mundo, armazem, "receber", 3);
    await antigo.motor.sincronizar();
    await editar(web, primeira, { title: "Versão 2" });
    await web.motor.sincronizar();
    const voo = antigo.motor.sincronizar();
    await assentar();
    if (encerrar) antigo.motor.encerrar();

    const novo = motorCom(mundo, undefined, { armazem });
    await editar(web, primeira, { title: "Versão 3" });
    await excluir(web, segunda);
    await web.motor.sincronizar();
    await novo.sincronizar();
    antigo.soltar();
    await voo;

    expect(await titulos(novo)).toEqual(["Versão 3"]);
  });

  test("a última página da carga completa não troca a cópia já carregada", async () => {
    const mundo = await comDuasNaWeb(1);
    const { web, primeira, armazem } = mundo;
    const antigo = motorComRespostaPresa(mundo, armazem, "receber", 2);
    const voo = antigo.motor.sincronizar();
    await assentar();
    if (encerrar) antigo.motor.encerrar();

    const novo = motorCom(mundo, undefined, { armazem });
    await editar(web, primeira, { title: "Versão 2" });
    await web.motor.sincronizar();
    await novo.sincronizar();
    antigo.soltar();
    await voo;

    expect(await titulos(novo)).toEqual(["Vai ser excluída", "Versão 2"]);
  });
});

describe("o cursor nulo se repete", () => {
  /** Um motor novo sobre o mesmo armazém que perde a rede logo depois de o cursor vencer. */
  function paraNoCursorVencido(mundo: Cenario, armazem: Armazem) {
    let vencido = false;
    return motorCom(
      mundo,
      (direto) => ({
        receber: async (pedido) => {
          if (vencido) throw new Error("sem rede");
          const resposta = await direto.receber(pedido);
          vencido = "status" in resposta && resposta.status === "cursor_expired";
          return resposta;
        },
      }),
      { armazem },
    );
  }

  test.each([
    ["restaurar o servidor", "restaurar"],
    ["o diário ser podado", "podar"],
  ])("a primeira carga, entregue depois de %s, não entra", async (_quando, causa) => {
    const mundo = await comDuasNaWeb();
    const { web, primeira, armazem, servidor, relogio } = mundo;
    // A primeira resposta fica presa; depois dela este motor não alcança mais o servidor, para
    // só a presa poder mudar alguma coisa.
    let soltar = () => {};
    let pedidos = 0;
    const antigo = motorCom(
      mundo,
      (direto) => ({
        receber: async (pedido) => {
          if (++pedidos > 1) throw new Error("sem rede");
          const resposta = await direto.receber(pedido);
          await new Promise<void>((pronto) => {
            soltar = pronto;
          });
          return resposta;
        },
      }),
      { armazem },
    );
    const voo = antigo.sincronizar();
    await assentar();

    await motorCom(mundo, undefined, { armazem }).sincronizar();
    await editar(web, primeira, { title: "Versão 2" });
    await web.motor.sincronizar();
    const novo = motorCom(mundo, undefined, { armazem });
    await novo.sincronizar();
    if (causa === "restaurar") servidor.restaurar(servidor.copiar());
    else {
      await editar(web, primeira, { title: "Versão 3" });
      await web.motor.sincronizar();
      relogio.avancar(95 * DIA);
      servidor.limpar();
    }
    await paraNoCursorVencido(mundo, armazem).sincronizar();
    const antes = await armazem.transacao((tx) => [tx.marcos(), tx.registros()]);

    soltar();
    await voo;

    expect(await armazem.transacao((tx) => [tx.marcos(), tx.registros()])).toEqual(antes);
  });
});

describe("motor encerrado", () => {
  test("não grava resposta, não envia e não aceita ação", async () => {
    const mundo = await comDuasNaWeb();
    const armazem = mundo.armazem;
    const antigo = motorComRespostaPresa(mundo, armazem, "enviar", 1);
    await antigo.motor.sincronizar();
    await antigo.motor.registrar({ command: "criarTarefa", changes: tarefaNova("Minha") });
    const voo = antigo.motor.sincronizar();
    await assentar();

    antigo.motor.encerrar();
    antigo.soltar();

    expect(await voo).toEqual({ situacao: "pausado", codigo: "encerrado" });
    expect((await antigo.motor.visao()).pendencias).toMatchObject([{ estado: "pendente" }]);
    await expect(
      antigo.motor.registrar({ command: "criarTarefa", changes: tarefaNova("Outra") }),
    ).rejects.toThrow("encerrado");
    expect(await antigo.motor.sincronizar()).toEqual({ situacao: "pausado", codigo: "encerrado" });
  });
});
