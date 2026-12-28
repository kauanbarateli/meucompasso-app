import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { AnexoNaoConferivel, criarConectorDeEnvioGmail } from "../google/envio-gmail.ts";
import { criarEnvioGmailSimulado } from "../google/simulador-envio-gmail.ts";
import type { PedidoExterno } from "../operacao.ts";

const pedido: PedidoExterno = {
  chave: "a".repeat(43),
  tipo: "gmail.enviar",
  titular: "titular-a",
  conta: "conexao-a",
  alvo: "rascunho-a",
  versaoObservada: null,
  mudancas: [
    { campo: "para", antes: null, depois: '["destinatario@exemplo.invalid"]' },
    { campo: "cc", antes: null, depois: "[]" },
    { campo: "assunto", antes: null, depois: "Assunto sintético" },
    { campo: "texto", antes: null, depois: "Texto sintético" },
    { campo: "conversa", antes: null, depois: "conversa-sintetica" },
    { campo: "referencia", antes: null, depois: "<anterior@exemplo.invalid>" },
  ],
};
const sinal = () => new AbortController().signal;

it("resposta perdida é conferida pela chave na mesma conta, sem segundo envio", async () => {
  const fake = criarEnvioGmailSimulado();
  fake.registrar("acesso-a");
  fake.registrar("acesso-b");
  fake.programar("gravou_sem_resposta");
  const conector = criarConectorDeEnvioGmail({
    transporte: fake.transporte,
    comAcesso: async (titular, conta, permissao, usar) => {
      if (
        titular !== "titular-a" ||
        conta !== "conexao-a" ||
        !["enviar_gmail", "consultar_gmail"].includes(permissao)
      )
        return false;
      await usar("acesso-a");
      return true;
    },
  });
  await expect(conector.executar(pedido, sinal())).rejects.toThrow();
  expect(await conector.conferir(pedido, sinal())).toEqual({ situacao: "encontrado" });
  expect(fake.contagens()).toEqual({ chamadas: 1, enviadas: 1, conferencias: 1 });
  expect(fake.enviadas("acesso-b")).toEqual([]);
  expect(conector.gravaAteMs).toBeNull();
});

it("sem prova ou sem leitura não autoriza concluir que nada foi enviado", async () => {
  const fake = criarEnvioGmailSimulado();
  fake.registrar("acesso-a");
  const conector = criarConectorDeEnvioGmail({
    transporte: fake.transporte,
    comAcesso: async () => false,
  });
  expect(await conector.executar(pedido, sinal())).toEqual({ situacao: "sem_permissao" });
  expect(await conector.conferir(pedido, sinal())).toEqual({ situacao: "nao_da_para_provar" });
  expect(fake.contagens().chamadas).toBe(0);
});

it("rejeita injeção de cabeçalho antes de chamar o transporte", async () => {
  const fake = criarEnvioGmailSimulado();
  fake.registrar("acesso-a");
  const conector = criarConectorDeEnvioGmail({
    transporte: fake.transporte,
    comAcesso: async (_t, _c, _p, usar) => {
      await usar("acesso-a");
      return true;
    },
  });
  const invalido = {
    ...pedido,
    mudancas: pedido.mudancas.map((item) =>
      item.campo === "assunto"
        ? { ...item, depois: "Assunto\r\nBcc: atacante@exemplo.invalid" }
        : item,
    ),
  };
  expect(await conector.executar(invalido, sinal())).toEqual({
    situacao: "nao_enviado",
    motivo: "mensagem_invalida",
  });
  expect(fake.contagens().chamadas).toBe(0);
});

it("conserva a conversa e a cadeia de referências sem permitir cabeçalhos forjados", async () => {
  const fake = criarEnvioGmailSimulado();
  fake.registrar("acesso-a");
  const conector = criarConectorDeEnvioGmail({
    transporte: fake.transporte,
    comAcesso: async (_t, _c, _p, usar) => {
      await usar("acesso-a");
      return true;
    },
  });
  const resposta = {
    ...pedido,
    mudancas: [
      ...pedido.mudancas,
      { campo: "referencias", antes: null, depois: '["<mais-antiga@exemplo.invalid>"]' },
    ],
  };
  await conector.executar(resposta, sinal());
  expect(fake.enviadas("acesso-a")[0]).not.toHaveProperty("texto");
  expect(fake.enviadas("acesso-a")[0]).not.toHaveProperty("para");
  expect(fake.enviadas("acesso-a")[0]).toMatchObject({
    conversa: "conversa-sintetica",
    referencia: "<anterior@exemplo.invalid>",
    referencias: ["<mais-antiga@exemplo.invalid>", "<anterior@exemplo.invalid>"],
  });
  const forjada = {
    ...resposta,
    mudancas: resposta.mudancas.map((m) =>
      m.campo === "referencias" ? { ...m, depois: '["<a@b>\\r\\nBcc: x@y>"]' } : m,
    ),
  };
  expect(await conector.executar(forjada, sinal())).toEqual({
    situacao: "nao_enviado",
    motivo: "mensagem_invalida",
  });
  expect(fake.contagens().chamadas).toBe(1);
});

it("não envia anexos sem confirmar versões, tamanhos e teto", async () => {
  const fake = criarEnvioGmailSimulado();
  fake.registrar("acesso-a");
  const conector = criarConectorDeEnvioGmail({
    transporte: fake.transporte,
    comAcesso: async (_t, _c, _p, usar) => {
      await usar("acesso-a");
      return true;
    },
  });
  const anexado = {
    ...pedido,
    mudancas: [
      ...pedido.mudancas,
      {
        campo: "anexos",
        antes: null,
        depois: JSON.stringify([
          {
            id: "id",
            versao: "v1",
            nome: "arquivo.pdf",
            tamanho: 10,
            tipo: "application/pdf",
            sha256: "a".repeat(64),
          },
        ]),
      },
    ],
  };
  expect(await conector.executar(anexado, sinal())).toEqual({
    situacao: "nao_enviado",
    motivo: "anexo_indisponivel",
  });
  expect(fake.contagens().chamadas).toBe(0);
});

it("recusa soma acima de 15 MB antes de abrir arquivo ou falar com o provedor", async () => {
  const fake = criarEnvioGmailSimulado();
  fake.registrar("acesso-a");
  let abriu = false;
  const conector = criarConectorDeEnvioGmail({
    transporte: fake.transporte,
    comAcesso: async (_t, _c, _p, usar) => {
      await usar("acesso-a");
      return true;
    },
    resolverAnexos: async () => {
      abriu = true;
      return [];
    },
  });
  const anexo = {
    id: "00000000-0000-4000-8000-000000000001",
    versao: "00000000-0000-4000-8000-000000000002",
    nome: "arquivo.pdf",
    tamanho: 15_000_001,
    tipo: "application/pdf",
    sha256: "a".repeat(64),
  };
  const grande = {
    ...pedido,
    mudancas: [
      ...pedido.mudancas,
      { campo: "anexos", antes: null, depois: JSON.stringify([anexo]) },
    ],
  };
  expect(await conector.executar(grande, sinal())).toEqual({
    situacao: "nao_enviado",
    motivo: "mensagem_invalida",
  });
  expect(abriu).toBe(false);
  expect(fake.contagens().chamadas).toBe(0);
});

it("não associa conversa de outra conta ao enviar uma resposta", async () => {
  const fake = criarEnvioGmailSimulado();
  fake.registrar("acesso-a", "conta-a", [
    { conversa: "conversa-sintetica", messageId: "<anterior@exemplo.invalid>" },
  ]);
  fake.registrar("acesso-b", "conta-b", []);
  const conector = criarConectorDeEnvioGmail({
    transporte: fake.transporte,
    comAcesso: async (_t, _c, _p, usar) => {
      await usar("acesso-b");
      return true;
    },
  });
  expect(await conector.executar(pedido, sinal())).toEqual({ situacao: "sem_permissao" });
  expect(fake.contagens().enviadas).toBe(0);
});

it("só passa os bytes que correspondem ao anexo confirmado", async () => {
  const fake = criarEnvioGmailSimulado();
  fake.registrar("acesso-a");
  const bytes = new TextEncoder().encode("arquivo sintético");
  const anexo = {
    id: "00000000-0000-4000-8000-000000000001",
    versao: "00000000-0000-4000-8000-000000000002",
    nome: "arquivo.pdf",
    tamanho: bytes.length,
    tipo: "application/pdf",
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  const anexado = {
    ...pedido,
    mudancas: [
      ...pedido.mudancas,
      { campo: "anexos", antes: null, depois: JSON.stringify([anexo]) },
    ],
  };
  fake.aoEnviar((mensagem) => expect(mensagem.anexos[0]?.bytes).toEqual(bytes));
  const acesso = async (
    _t: string,
    _c: string,
    _p: string,
    usar: (token: string) => Promise<void>,
  ) => {
    await usar("acesso-a");
    return true;
  };
  const bom = criarConectorDeEnvioGmail({
    transporte: fake.transporte,
    comAcesso: acesso,
    resolverAnexos: async () => [{ metadados: anexo, bytes }],
  });
  expect(await bom.executar(anexado, sinal())).toEqual({ situacao: "feito" });
  const ruim = criarConectorDeEnvioGmail({
    transporte: fake.transporte,
    comAcesso: acesso,
    resolverAnexos: async () => [{ metadados: anexo, bytes: new Uint8Array(bytes.length) }],
  });
  expect(await ruim.executar(anexado, sinal())).toEqual({
    situacao: "nao_enviado",
    motivo: "anexo_indisponivel",
  });
  expect(fake.contagens().chamadas).toBe(1);
});

it("com somente envio, perda de resposta não vira autorização para reenviar", async () => {
  const fake = criarEnvioGmailSimulado();
  fake.registrar("acesso-a");
  fake.programar("gravou_sem_resposta");
  const conector = criarConectorDeEnvioGmail({
    transporte: fake.transporte,
    comAcesso: async (_t, _c, permissao, usar) => {
      if (permissao !== "enviar_gmail") return false;
      await usar("acesso-a");
      return true;
    },
  });
  await expect(conector.executar(pedido, sinal())).rejects.toThrow();
  expect(await conector.conferir(pedido, sinal())).toEqual({ situacao: "nao_da_para_provar" });
  expect(fake.contagens()).toEqual({ chamadas: 1, enviadas: 1, conferencias: 0 });
});

it("erro antes de chamar o Google devolve a proposta a quem confirmou, sem recusar de vez", async () => {
  const fake = criarEnvioGmailSimulado();
  fake.registrar("acesso-a");
  const conector = criarConectorDeEnvioGmail({
    transporte: fake.transporte,
    async comAcesso() {
      throw new Error("Banco sintético fora do ar.");
    },
  });

  expect(await conector.executar(pedido, sinal())).toEqual({
    situacao: "limite_de_uso",
    esperarSegundos: 60,
    semResposta: true,
  });
  expect(fake.contagens().chamadas).toBe(0);
});

it.each([
  [
    "o anexo mudou ou sumiu",
    new AnexoNaoConferivel(),
    { situacao: "nao_enviado", motivo: "anexo_indisponivel" },
  ],
  [
    "o armazenamento está fora do ar",
    new Error("Armazenamento sintético fora do ar."),
    { situacao: "limite_de_uso", esperarSegundos: 60, semResposta: true },
  ],
] as const)("quando %s, nada é enviado", async (_caso, erro, esperado) => {
  const fake = criarEnvioGmailSimulado();
  fake.registrar("acesso-a");
  const conector = criarConectorDeEnvioGmail({
    transporte: fake.transporte,
    comAcesso: async () => false,
    resolverAnexos: async () => {
      throw erro;
    },
  });
  const anexo = {
    id: "00000000-0000-4000-8000-000000000001",
    versao: "00000000-0000-4000-8000-000000000002",
    nome: "arquivo.pdf",
    tamanho: 10,
    tipo: "application/pdf",
    sha256: "a".repeat(64),
  };
  const anexado = {
    ...pedido,
    mudancas: [
      ...pedido.mudancas,
      { campo: "anexos", antes: null, depois: JSON.stringify([anexo]) },
    ],
  };

  expect(await conector.executar(anexado, sinal())).toEqual(esperado);
  expect(fake.contagens().chamadas).toBe(0);
});
