import { test } from "./casca.ts";
import {
  exercitarCopiaGoogle,
  exercitarDesfechoDaCopia,
  exercitarDownloadProibido,
  prepararCopiaGoogle,
} from "./copia-google-cenario.ts";

test("copia o Google com confirmação e retoma a mesma operação sem resposta", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "Usa o provedor sintético compartilhado pelas duas cascas.");
  await app.abrir();
  await prepararCopiaGoogle(page);
  await exercitarCopiaGoogle(page);
});

test("explica o aceite pendente e volta à confirmação", async ({ page, app, casca }) => {
  test.skip(casca !== "memoria", "Usa o provedor sintético compartilhado pelas duas cascas.");
  await app.abrir();
  await prepararCopiaGoogle(page);
  const { exercitarAceiteDaCopia } = await import("./copia-google-cenario.ts");
  await exercitarAceiteDaCopia(page);
});

test("o dono do arquivo não permite baixar: só resta vincular", async ({ page, app, casca }) => {
  test.skip(casca !== "memoria", "Usa o provedor sintético compartilhado pelas duas cascas.");
  await app.abrir();
  await prepararCopiaGoogle(page, false);
  await exercitarDownloadProibido(page);
});

for (const [estado, texto] of [
  ["pronta", "Cópia pronta no seu Drive"],
  ["falhou", "ultrapassa 10 MB"],
] as const)
  test(`a janela acompanha a cópia que termina como ${estado}`, async ({ page, app, casca }) => {
    test.skip(casca !== "memoria", "Usa o provedor sintético compartilhado pelas duas cascas.");
    await app.abrir();
    await prepararCopiaGoogle(page);
    await exercitarDesfechoDaCopia(page, estado, texto);
  });
