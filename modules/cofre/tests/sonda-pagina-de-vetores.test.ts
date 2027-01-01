// biome-ignore-all lint/suspicious/noExplicitAny: o adaptador de Worker simula mensagens de navegador na prova.
/**
 * REV-MC27-01 · item 2. Roda modules/cofre/tests/vetores.ts, a página que o construtor abre nos
 * navegadores, no Node, com o trabalhador real em outro fio. Serve para saber o que ela percebe.
 * Vai em modules/cofre/tests (projeto `unidade`).
 */
import { Worker as Fio } from "node:worker_threads";
import { afterAll, expect, it, vi } from "vitest";

class T {
  onmessage: any = null;
  onerror: any = null;
  #fio: Fio;
  constructor(url: URL) {
    this.#fio = new Fio(
      `const {parentPort,workerData}=require("node:worker_threads");
       globalThis.self={onmessage:null,postMessage:(d,o)=>parentPort.postMessage(d,o.transfer)};
       import(workerData).then(()=>parentPort.on("message",(data)=>self.onmessage({data})));`,
      { eval: true, workerData: String(url) },
    );
    this.#fio.on("message", (d) => this.onmessage?.({ data: d }));
    this.#fio.on("error", () => this.onerror?.({ preventDefault() {} }));
  }
  postMessage(d: any, t: any) {
    this.#fio.postMessage(d, t);
  }
  terminate() {
    void this.#fio.terminate();
  }
}
afterAll(() => vi.unstubAllGlobals());

it("página de vetores do Cofre", async () => {
  const janela: { prova?: { conferir(): Promise<{ passou: number; falhou: string[] }> } } = {};
  vi.stubGlobal("Worker", T);
  vi.stubGlobal("window", janela);
  await import("./vetores.ts");
  const r = await janela.prova?.conferir();
  if (!r) throw new Error("A página de vetores não foi montada.");
  process.stdout.write(`\nVETORES ${JSON.stringify(r)}\n`);
  expect(r.falhou).toEqual([]);
  expect(r.passou).toBeGreaterThan(0);
}, 60_000);
