/**
 * A segunda camada da lista de fornecedores: o cabeçalho de verdade das telas de autorização,
 * com o endereço montado em execução, que a leitura do código não vê.
 */
import { FORNECEDORES, foraDaLista } from "../servidor/fornecedores.ts";
import { expect, test } from "./apoio.ts";

for (const cliente of ["loopback", "esquema"] as const) {
  test(`a política das telas não libera ninguém de fora, com retorno por ${cliente}`, async ({
    page,
    servico,
  }) => {
    await servico.chegarAoAceite(page, cliente);
    await expect.poll(() => servico.politicas.length).toBeGreaterThan(0);
    // O retorno daquele pedido, no computador da pessoa: a origem inteira, com a porta. Esquema
    // de aplicativo não tem origem, e vale ele mesmo.
    const retorno = new URL(servico.retornos[cliente]);
    const daPessoa = [retorno.origin === "null" ? retorno.protocol : retorno.origin];

    for (const politica of servico.politicas) {
      expect(foraDaLista(politica, FORNECEDORES, daPessoa), politica).toEqual([]);
    }
  });
}
