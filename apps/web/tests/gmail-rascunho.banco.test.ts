import { arquivosNoServidor } from "@app/arquivos/servidor";
import { fuso } from "@app/base/tempo";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { textosAtuais } from "../legal/textos.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    conta: contaNoServidor,
    modulos: [contaNoServidor, arquivosNoServidor],
  });
});
afterAll(() => ambiente?.fechar());
it("o rascunho é privado e o recibo não expõe texto ou destinatários", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  await aceitar(ambiente.banco, a.titular, textosAtuais());
  await aceitar(ambiente.banco, b.titular, textosAtuais());
  const draft = {
    connection: ambiente.novoId(),
    to: ["pessoa@exemplo.invalid"],
    cc: [],
    subject: "Assunto sintético",
    body: "Segredo sintético",
    attachments: [],
    thread: null,
    message_id: null,
    references: [],
  };
  const criado = await a.comando("criarRascunhoGmail", { changes: { draft: { next: draft } } });
  expect(criado.corpo.receipt.result).toBe("applied");
  expect(JSON.stringify(criado.corpo.receipt)).not.toContain("Segredo sintético");
  expect(JSON.stringify(criado.corpo.receipt)).not.toContain("pessoa@exemplo.invalid");
  expect((await a.consulta("rascunhosGmail")).corpo.data).toEqual(
    expect.arrayContaining([expect.objectContaining({ draft })]),
  );
  expect((await b.consulta("rascunhosGmail")).corpo.data).toEqual([]);
  const id = criado.corpo.receipt.entity_id;
  const apagado = await b.comando("apagarRascunhoGmail", { entity_id: id, observed_version: 1 });
  expect(apagado.corpo.receipt.result).not.toBe("applied");
  const dados = arquivosNoServidor.dadosDaConta;
  const exportar = dados.exportar;
  const contexto = (banco: Parameters<typeof exportar>[0]["banco"], titular: typeof a.titular) => ({
    banco,
    titular,
    agora: ambiente.relogio.agora(),
    fuso: fuso("UTC"),
  });
  const copiaA = await ambiente.banco.lerComoPessoa(a.titular, (banco) =>
    exportar(contexto(banco, a.titular)),
  );
  const copiaB = await ambiente.banco.lerComoPessoa(b.titular, (banco) =>
    exportar(contexto(banco, b.titular)),
  );
  expect(JSON.stringify(copiaA)).toContain("Segredo sintético");
  expect(JSON.stringify(copiaB)).not.toContain("Segredo sintético");
  await ambiente.banco.comoPessoa(a.titular, (banco) =>
    dados.excluirDoTitular(contexto(banco, a.titular)),
  );
  expect((await a.consulta("rascunhosGmail")).corpo.data).toEqual([]);
});
