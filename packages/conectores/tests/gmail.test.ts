import { expect, it } from "vitest";
import { conectorDoGmail } from "../google/gmail.ts";
import { criarGmailSimulado } from "../google/simulador-gmail.ts";

it("pesquisa por conta, texto, remetente, período e anexo sem trazer o corpo", async () => {
  const simulado = criarGmailSimulado();
  const mensagem = {
    id: "m1",
    assunto: "Plano de ensino",
    remetente: "docente@example.invalid",
    data: "2026-12-10",
    texto: "Corpo sintético",
    html: null,
    anexos: [
      { id: "a1", nome: "plano.pdf", tipo: "application/pdf", tamanho: 1, linkDoDrive: null },
    ],
  };
  simulado.registrar("acesso-a", [mensagem]);
  simulado.registrar("acesso-b", []);
  const conector = conectorDoGmail(simulado.transporte);
  const filtro = {
    texto: "ensino",
    remetente: "docente",
    depois: "2026-12-01",
    antes: "2026-12-31",
    comAnexo: true,
  };
  const sinal = new AbortController().signal;
  const encontrados = await conector.procurar("acesso-a", filtro, sinal);
  expect(encontrados).toHaveLength(1);
  expect(encontrados[0]).not.toHaveProperty("texto");
  expect(await conector.procurar("acesso-b", filtro, sinal)).toEqual([]);
  expect(await conector.abrir("acesso-b", "m1", sinal)).toBeNull();
  simulado.falhar("acesso-a");
  await expect(conector.procurar("acesso-a", filtro, sinal)).rejects.toThrow("Conta indisponível.");
  expect(await conector.procurar("acesso-b", filtro, sinal)).toEqual([]);
});

it("os metadados para responder pertencem à mensagem aberta, não à lista da pesquisa", async () => {
  const fake = criarGmailSimulado();
  fake.registrar("a", [
    {
      id: "m1",
      assunto: "Assunto sintético",
      remetente: "remetente@exemplo.invalid",
      data: "2026-12-10",
      texto: "Mensagem sintética",
      html: null,
      anexos: [],
      resposta: {
        conversa: "thread-1",
        messageId: "<anterior@exemplo.invalid>",
        referencias: ["<mais-antiga@exemplo.invalid>"],
        replyTo: ["resposta@exemplo.invalid"],
        from: "remetente@exemplo.invalid",
        to: ["dona@exemplo.invalid"],
        cc: ["copia@exemplo.invalid"],
      },
    },
  ]);
  const leitor = conectorDoGmail(fake.transporte);
  const sinal = new AbortController().signal;
  const lista = await leitor.procurar(
    "a",
    { texto: "", remetente: "", depois: null, antes: null, comAnexo: false },
    sinal,
  );
  expect(lista[0]).not.toHaveProperty("resposta");
  expect((await leitor.abrir("a", "m1", sinal))?.resposta).toMatchObject({
    conversa: "thread-1",
    to: ["dona@exemplo.invalid"],
    cc: ["copia@exemplo.invalid"],
  });
});
