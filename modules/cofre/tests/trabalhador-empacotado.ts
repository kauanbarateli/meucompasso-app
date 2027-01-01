import { strict as assert } from "node:assert";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import vetores from "../../../docs/provas/PR-08/vetores/cofre-v1.json" with { type: "json" };

if (!isMainThread) {
  assert.ok(parentPort);
  const porta = parentPort;
  const escopo = {
    onmessage: null as ((evento: { data: unknown }) => Promise<void>) | null,
    postMessage: (dados: unknown, opcoes: { transfer: ArrayBuffer[] }) =>
      porta.postMessage(dados, opcoes.transfer),
  };
  Object.assign(globalThis, { self: escopo });
  await import(workerData as string);
  porta.on("message", (data) => void escopo.onmessage?.({ data }));
} else {
  const [, , pasta] = process.argv;
  assert.ok(pasta, "Informe a pasta temporária com o pacote.");
  const navegador = join(pasta, "verificador", "navegador");
  const pagina = await readFile(join(navegador, "pagina.html"), "utf8");
  const referencias = [...pagina.matchAll(/"\.\/(assets\/[^"]+\.js)"/g)];
  const pacotes = await Promise.all(
    referencias.map(([, arquivo = ""]) => readFile(join(navegador, arquivo), "utf8")),
  );
  const entrada = pacotes.join("\n").match(/argon2\.worker-[\w-]+\.js/)?.[0];
  assert.ok(entrada, "O trabalhador de Argon2 deve ser um arquivo próprio do pacote.");
  const arquivo = join(navegador, "assets", entrada);
  const trabalhadorJs = await readFile(arquivo, "utf8");
  assert.ok(trabalhadorJs.includes("Copyright (c) 2020 Dani Biró"));
  assert.ok(trabalhadorJs.includes("The Go Authors"));
  for (const { senha } of Object.values(vetores.cofres)) {
    const trabalhador = new Worker(new URL(import.meta.url), {
      workerData: pathToFileURL(arquivo).href,
    });
    try {
      const senhaNormalizada = senha.password.replace(/\p{Zs}/gu, " ").normalize("NFC");
      trabalhador.postMessage({
        senha: new TextEncoder().encode(senhaNormalizada),
        sal: new Uint8Array(Buffer.from(senha.argon_salt, "base64url")),
      });
      const [saida] = await once(trabalhador, "message", { signal: AbortSignal.timeout(15_000) });
      assert.ok(
        saida instanceof Uint8Array && Buffer.from(saida).toString("base64url") === senha.root,
        "A saída do trabalhador deve coincidir com a raiz do vetor.",
      );
    } finally {
      await trabalhador.terminate();
    }
  }
  console.log(
    "Trabalhador empacotado: raízes Argon2id dos dois Cofres e aviso de licença conferidos.",
  );
}
