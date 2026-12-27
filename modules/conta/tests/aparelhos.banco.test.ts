/** A exportação da conta leva os aparelhos, que ficam no esquema de identidade. */

import { afterAll, beforeAll, expect, it } from "vitest";
import { type Ambiente, abrirAmbiente } from "../../../packages/testes/ambiente.ts";
import { contaNoServidor } from "../servidor.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: [contaNoServidor], conta: contaNoServidor });
});
afterAll(() => ambiente?.fechar());

const registrar = (titular: string, nome: string, id: string) =>
  ambiente.comoAdmin(
    `INSERT INTO identity.device (owner_id, client_id, id, name, app_version, last_contact_at)
     VALUES ($1, 'app-mac', $2, $3, '0.1.0', now())`,
    [titular, id, nome],
  );

it("leva os aparelhos da própria conta, com nome, versão e último contato", async () => {
  const [ana, beto] = [await ambiente.pessoa(), await ambiente.pessoa()];
  await registrar(ana.titular, "Mac de Ana", "a".repeat(43));
  await registrar(beto.titular, "Mac de Beto", "b".repeat(43));

  const parte = contaNoServidor.dadosDaConta.partesAdicionais?.find(
    ({ tipo }) => tipo === "aparelhos",
  );
  if (!parte) throw new Error("A conta precisa exportar os aparelhos.");
  const aparelhos = await ambiente.banco.comoPessoa(ana.titular, (banco) =>
    parte.ler({ banco, titular: ana.titular } as never, null, 1),
  );
  expect(aparelhos.depois).toBeNull();
  expect(aparelhos.linhas).toEqual([
    expect.objectContaining({
      name: "Mac de Ana",
      app_version: "0.1.0",
      last_contact_at: expect.any(Date),
      ended_at: null,
    }),
  ]);
});
