import { createHash } from "node:crypto";
import { criarArmazenamentoS3 } from "@app/conectores/armazenamento";
import { criarSimuladorS3 } from "@app/conectores/simulador-armazenamento";
import { criarApiDeArquivos } from "@app/servidor/arquivos";
import { abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { MODULO_DE_TESTE } from "@app/testes/modulo";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterAll(() => ambiente?.fechar());

async function bancada() {
  const pessoa = await ambiente.pessoa();
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const agora = () => new Date(ambiente.relogio.agora());
  const simulador = criarSimuladorS3({ acesso, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
    cabecalhosSeguros: true,
  });
  const exemplo = {
    ...MODULO_DE_TESTE,
    dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
    finalidadesDeArquivo: {
      documento: { tamanhoMaximo: 1024, tipos: ["application/pdf"], imagem: false },
    },
  };
  const fontes = {
    ...ambiente.fontes,
    armazenamento,
    modulos: [...ambiente.fontes.modulos, exemplo],
  };
  const api = criarApiDeArquivos(fontes);
  const dados = () => ({
    operation_id: ambiente.novoId(),
    purpose: "documento",
    name: "sintetico.pdf",
    size: 1,
    sha256: createHash("sha256").update("x").digest("hex"),
  });
  const pedir = (corpo: object, headers: Record<string, string> = {}) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/pedir`, {
        method: "POST",
        headers: {
          ...pessoa.cabecalhos,
          origin: ORIGEM,
          "content-type": "application/json",
          ...headers,
        },
        body: JSON.stringify(corpo),
      }),
    );
  return { pessoa, fontes, pedir, dados, armazenamento };
}

it("recusa escrita de origem alheia mesmo com sessão válida", async () => {
  const b = await bancada();
  expect((await b.pedir(b.dados(), { origin: "https://outra.exemplo.invalid" })).status).toBe(403);
  expect((await b.pedir(b.dados())).status).toBe(200);
});

it("confere a conta para a qual a tela foi montada", async () => {
  const b = await bancada();
  const outra = await ambiente.pessoa();
  expect((await b.pedir(b.dados(), { "x-app-account": outra.titular })).status).toBe(401);
  expect((await b.pedir(b.dados())).status).toBe(200);
});

it("recusa escrita sem a conta para a qual a tela foi montada", async () => {
  const b = await bancada();
  const headers = new Headers(b.pessoa.cabecalhos);
  headers.delete("x-app-account");
  headers.set("origin", ORIGEM);
  headers.set("content-type", "application/json");
  const resposta = await criarApiDeArquivos(b.fontes).tratar(
    new Request(`${ORIGEM}/api/v1/arquivos/pedir`, {
      method: "POST",
      headers,
      body: JSON.stringify(b.dados()),
    }),
  );
  expect(resposta.status).toBe(400);
  expect((await b.pedir(b.dados())).status).toBe(200);
});

it("recusa cliente autorizado sem a capacidade de escrever arquivos", async () => {
  const b = await bancada();
  const api = criarApiDeArquivos({
    ...b.fontes,
    sessoes: {
      sessaoDe: async () => ({
        titular: b.pessoa.titular,
        canal: "mac",
        cliente: "sintetico",
        doAplicativo: false,
        capacidades: new Set<string>(),
      }),
    },
  });
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/arquivos/pedir`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(b.dados()),
    }),
  );
  expect(resposta.status).toBe(403);
  expect((await b.pedir(b.dados())).status).toBe(200);
});

it("recusa corpo JSON acima de 8 KiB mesmo quando os campos são válidos", async () => {
  const b = await bancada();
  const resposta = await b.pedir({ ...b.dados(), enchimento: "x".repeat(8192) });
  expect(resposta.status).toBe(400);
  expect((await b.pedir(b.dados())).status).toBe(200);
});

it("o vigésimo primeiro envio aberto é recusado com resposta própria", async () => {
  const b = await bancada();
  for (let n = 0; n < 20; n++) expect((await b.pedir(b.dados())).status).toBe(200);
  const resposta = await b.pedir(b.dados());
  expect(resposta.status).toBe(429);
  expect((await resposta.json()).error.code).toBe("limite_envios");
});

it("informa em megabytes o tamanho máximo antes de aceitar o envio", async () => {
  const b = await bancada();
  const resposta = await b.pedir({ ...b.dados(), size: 1025 });
  expect(resposta.status).toBe(400);
  const mensagem = (await resposta.json()).error.message;
  expect(mensagem).toMatch(/MB/);
  expect(mensagem).toContain("1.024");
});

it("posse antiga não publica enquanto a nova posse ainda confere", async () => {
  const pessoa = await ambiente.pessoa();
  const agora = () => new Date(ambiente.relogio.agora());
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const base = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
    cabecalhosSeguros: true,
  });
  let soltarAntiga!: () => void,
    soltarNova!: () => void,
    avisarAntiga!: () => void,
    avisarNova!: () => void;
  const esperaAntiga = new Promise<void>((r) => {
    soltarAntiga = r;
  });
  const esperaNova = new Promise<void>((r) => {
    soltarNova = r;
  });
  const iniciouAntiga = new Promise<void>((r) => {
    avisarAntiga = r;
  });
  const iniciouNova = new Promise<void>((r) => {
    avisarNova = r;
  });
  let gravacoes = 0;
  const armazenamento = {
    ...base,
    gravar: async (dados: Parameters<typeof base.gravar>[0]) => {
      gravacoes++;
      if (gravacoes === 1) {
        avisarAntiga();
        await esperaAntiga;
      } else if (gravacoes === 2) {
        avisarNova();
        await esperaNova;
      }
      return base.gravar(dados);
    },
  };
  const exemplo = {
    ...MODULO_DE_TESTE,
    dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
    finalidadesDeArquivo: {
      documento: { tamanhoMaximo: 1024, tipos: ["application/pdf"], imagem: false },
    },
  };
  const api = criarApiDeArquivos({
    ...ambiente.fontes,
    armazenamento,
    modulos: [...ambiente.fontes.modulos, exemplo],
  });
  const enviar = (caminho: string, dados: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(dados),
      }),
    );
  const bytes = new TextEncoder().encode("%PDF-1.4\n%%EOF\n");
  const pedido = await enviar("pedir", {
    operation_id: ambiente.novoId(),
    purpose: "documento",
    name: "sintetico.pdf",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  expect(pedido.status).toBe(200);
  const criado = (await pedido.json()).data;
  expect(
    (
      await simulador.atender(
        new Request(criado.upload_url, {
          method: "PUT",
          headers: criado.upload_headers,
          body: bytes,
        }),
      )
    ).status,
  ).toBe(200);
  const antiga = enviar("finalizar", {
    operation_id: ambiente.novoId(),
    id: criado.id,
    version_id: criado.version_id,
  });
  await iniciouAntiga;
  let nova: Promise<Response> | undefined;
  let respostaAntiga: Response | undefined;
  try {
    await ambiente.comoAdmin(
      "UPDATE stored_versions SET checking_until = statement_timestamp() - interval '1 second' WHERE owner_id = $1 AND id = $2",
      [pessoa.titular, criado.version_id],
    );
    nova = enviar("finalizar", {
      operation_id: ambiente.novoId(),
      id: criado.id,
      version_id: criado.version_id,
    });
    await iniciouNova;
    soltarAntiga();
    respostaAntiga = await antiga;
    const status = await ambiente.comoAdmin<{ status: string }>(
      "SELECT status FROM stored_versions WHERE owner_id = $1 AND id = $2",
      [pessoa.titular, criado.version_id],
    );
    expect(status[0]?.status).toBe("checking");
  } finally {
    soltarAntiga();
    soltarNova();
  }
  expect(respostaAntiga?.status).toBe(409);
  expect((await nova)?.status).toBe(200);
});

it("recusa nome composto somente de ligadores invisíveis", async () => {
  const b = await bancada();
  expect((await b.pedir({ ...b.dados(), name: "\u200d\u200d" })).status).toBe(400);
  expect((await b.pedir({ ...b.dados(), name: "👨‍👩‍👧.pdf" })).status).toBe(200);
});

/** Um toque no armazenamento, seja qual for, fica na lista. */
function vigiado(armazenamento: Awaited<ReturnType<typeof bancada>>["armazenamento"]) {
  const toques: string[] = [];
  const vigia = Object.fromEntries(
    (["pedirEnvio", "ler", "gravar", "enderecoLeitura"] as const).map((nome) => [
      nome,
      (entrada: never) => {
        toques.push(nome);
        return (armazenamento[nome] as (valor: never) => unknown)(entrada);
      },
    ]),
  ) as unknown as typeof armazenamento;
  return { vigia, toques };
}

it.each(["web", "mac", "agente"] as const)(
  "com aceite pendente, o canal %s não pede, não finaliza, não lê e não toca nos bytes",
  async (canal) => {
    const b = await bancada();
    const reserva = (await (await b.pedir(b.dados())).json()).data;
    const { vigia, toques } = vigiado(b.armazenamento);
    let leituras = 0;
    const api = criarApiDeArquivos({
      ...b.fontes,
      armazenamento: vigia,
      aceitesExigidos: { termos: 1 },
      conta: {
        ler: (banco, titular) => {
          leituras += 1;
          return b.fontes.conta.ler(banco, titular);
        },
      },
      sessoes: {
        sessaoDe: async () => ({
          titular: b.pessoa.titular,
          canal,
          cliente: "sintetico",
          doAplicativo: false,
          capacidades: "todas" as const,
        }),
      },
    });
    const chamar = (caminho: string, corpo?: object) =>
      api.tratar(
        new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
          method: corpo ? "POST" : "GET",
          headers: { origin: ORIGEM, "content-type": "application/json" },
          ...(corpo && { body: JSON.stringify(corpo) }),
        }),
      );
    const casos = [
      ["pedir", b.dados()],
      ["pedir", { ...b.dados(), purpose: "outra" }],
      ["pedir", { ...b.dados(), size: 1025 }],
      [
        "finalizar",
        { id: reserva.id, version_id: reserva.version_id, operation_id: ambiente.novoId() },
      ],
      [reserva.id, undefined],
      // Malformado: o aceite vem antes de o formato ser olhado.
      ["pedir", {}],
      ["finalizar", {}],
      ["abc", undefined],
    ] as const;

    for (const [caminho, corpo] of casos) {
      leituras = 0;
      const resposta = await chamar(caminho, corpo);

      expect([caminho, resposta.status, (await resposta.json()).error?.code]).toEqual([
        caminho,
        403,
        "aceite_pendente",
      ]);
      // Uma leitura da conta por pedido, a mesma que já existia: a trava não custa outra.
      expect([caminho, leituras]).toEqual([caminho, 1]);
    }
    expect(toques).toEqual([]);
    const versoes = await ambiente.comoAdmin(
      "SELECT status FROM stored_versions WHERE owner_id = $1",
      [b.pessoa.titular],
    );
    expect(versoes).toEqual([{ status: "pending" }]);
  },
);

it.each(["pedir", "finalizar"])(
  "%s: com aceite pendente o corpo nem é lido, e depois do aceite é",
  async (rota) => {
    const b = await bancada();
    let lido = false;
    const enviar = (aceitesExigidos?: Record<string, number>) => {
      lido = false;
      // Sem folga na fila, `pull` só roda quando alguém lê.
      const corpo = new ReadableStream(
        {
          pull: (controle) => {
            lido = true;
            controle.enqueue(new TextEncoder().encode("{}"));
            controle.close();
          },
        },
        { highWaterMark: 0 },
      );
      return criarApiDeArquivos({
        ...b.fontes,
        ...(aceitesExigidos && { aceitesExigidos }),
      }).tratar(
        new Request(`${ORIGEM}/api/v1/arquivos/${rota}`, {
          method: "POST",
          headers: { ...b.pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
          body: corpo,
          duplex: "half",
        } as RequestInit),
      );
    };

    expect((await enviar({ termos: 99 })).status).toBe(403);
    expect(lido).toBe(false);

    // Quem prova que o aviso de leitura funciona: sem exigência, o mesmo corpo é lido.
    expect((await enviar()).status).not.toBe(403);
    expect(lido).toBe(true);
  },
);
