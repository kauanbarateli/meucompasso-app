import { strict as assert } from "node:assert";
import { test } from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { emudecer, instalar } from "./provedor-mudo.ts";

function montar() {
  let mudo = false;
  const anotadas: string[] = [];
  const provedor = emudecer(
    "google",
    {
      nome: "Google",
      autorizador: {
        renovar: async (_credencial: string, _sinal: AbortSignal) => "renovado",
        decidir: (endereco: string) => endereco,
      },
      transportarGoogle: async (_pedido: Request) => "respondido",
    },
    () => mudo,
    (servico) => anotadas.push(servico),
  );
  return {
    provedor,
    anotadas,
    calar: (valor: boolean) => {
      mudo = valor;
    },
  };
}

test("no ar, a chamada de rede responde como sem o ensaio", async () => {
  const { provedor, anotadas } = montar();
  const sinal = new AbortController().signal;
  assert.equal(await provedor.autorizador.renovar("x", sinal), "renovado");
  assert.deepEqual(anotadas, []);
});

test("mudo, a chamada não responde até o prazo de quem chamou vencer", async () => {
  const { provedor, anotadas, calar } = montar();
  calar(true);
  const corte = new AbortController();
  const chamada = provedor.autorizador.renovar("x", corte.signal);
  const primeiro = await Promise.race([
    chamada.then(() => "respondeu").catch(() => "recusou"),
    new Promise((pronto) => setTimeout(() => pronto("calado"), 30)),
  ]);
  assert.equal(primeiro, "calado");
  corte.abort(new Error("prazo de quem chamou"));
  await assert.rejects(chamada, /prazo de quem chamou/);
  assert.deepEqual(anotadas, ["google"]);
});

test("o sinal também vale dentro do pedido, e o já vencido recusa na hora", async () => {
  const { provedor, anotadas, calar } = montar();
  calar(true);
  const pedido = new Request("http://localhost/x", {
    signal: AbortSignal.abort(new Error("vencido")),
  });
  await assert.rejects(provedor.transportarGoogle(pedido), /vencido/);
  assert.deepEqual(anotadas, ["google"]);
});

test("o que não leva sinal não é chamada de rede e passa mesmo mudo", () => {
  const { provedor, anotadas, calar } = montar();
  calar(true);
  assert.equal(provedor.autorizador.decidir("a"), "a");
  assert.equal(provedor.nome, "Google");
  assert.deepEqual(anotadas, []);
});

test("o cadastro que o serviço instala sai com Google e ClickUp emudecidos", async () => {
  const alvo: Record<symbol, unknown> = {};
  const anotadas: string[] = [];
  instalar(
    alvo,
    () => true,
    (servico) => anotadas.push(servico),
  );
  const chave = Symbol.for("@app/web/registro-provedores");
  const chamar = async (_sinal: AbortSignal) => "respondido";
  alvo[chave] = () => [
    { servico: "clickup", chamar },
    { servico: "agenda-simulada", chamar },
  ];
  const cadastrar = alvo[chave] as (origem: string) => { chamar: typeof chamar }[];
  const [clickup, outro] = cadastrar("http://localhost:1");
  const vencido = AbortSignal.abort(new Error("vencido"));
  await assert.rejects(async () => clickup?.chamar(vencido), /vencido/);
  assert.equal(await outro?.chamar(vencido), "respondido");
  assert.deepEqual(anotadas, ["clickup"]);
});

test("o pedido calado ainda vence depois de uma coleta de memória", async () => {
  setFlagsFromString("--expose-gc");
  const coletar = runInNewContext("gc") as () => void;
  const { provedor, calar } = montar();
  calar(true);
  // O pedido nasce dentro da chamada, como no produto: ninguém mais o segura.
  const chamada = provedor.transportarGoogle(
    new Request("http://localhost/x", { signal: AbortSignal.timeout(200) }),
  );
  const fim = chamada.then(
    () => "respondeu",
    () => "venceu",
  );
  for (let i = 0; i < 5; i++) {
    await new Promise((pronto) => setTimeout(pronto, 10));
    coletar();
  }
  const desfecho = await Promise.race([
    fim,
    new Promise((pronto) => setTimeout(() => pronto("pendurou"), 1_000)),
  ]);
  assert.equal(desfecho, "venceu");
});
