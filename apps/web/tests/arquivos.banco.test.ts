import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { criarArmazenamentoS3 } from "@app/conectores/armazenamento";
import { criarSimuladorS3 } from "@app/conectores/simulador-armazenamento";
import { criarApiDeArquivos } from "@app/servidor/arquivos";
import { abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { MODULO_DE_TESTE } from "@app/testes/modulo";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

function pdfSintetico(): Uint8Array<ArrayBuffer> {
  let texto = "%PDF-1.4\n";
  const posicoes = [0];
  for (const objeto of [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n",
  ]) {
    posicoes.push(Buffer.byteLength(texto));
    texto += objeto;
  }
  const xref = Buffer.byteLength(texto);
  texto += "xref\n0 3\n0000000000 65535 f \n";
  for (const posicao of posicoes.slice(1))
    texto += `${String(posicao).padStart(10, "0")} 00000 n \n`;
  texto += `trailer\n<< /Size 3 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(texto);
}

let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterAll(() => ambiente?.fechar());

it("recusa finalidade que nenhum módulo declarou antes de aceitar bytes", async () => {
  const pessoa = await ambiente.pessoa();
  const api = criarApiDeArquivos(ambiente.fontes);
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/arquivos/pedir`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ operation_id: ambiente.novoId(), purpose: "desconhecida", size: 1 }),
    }),
  );
  expect(resposta.status).toBe(400);
  expect((await resposta.json()).error.code).toBe("invalido");
});

it("informa o tamanho máximo da finalidade antes de aceitar o envio", async () => {
  const pessoa = await ambiente.pessoa();
  const exemplo = {
    ...MODULO_DE_TESTE,
    dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
    finalidadesDeArquivo: {
      exemplo: { tamanhoMaximo: 123, tipos: ["application/pdf"], imagem: false },
    },
  };
  const api = criarApiDeArquivos({
    ...ambiente.fontes,
    modulos: [...ambiente.fontes.modulos, exemplo],
  });
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/arquivos/pedir`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ operation_id: ambiente.novoId(), purpose: "exemplo", size: 124 }),
    }),
  );
  expect(resposta.status).toBe(400);
  const corpo = await resposta.json();
  expect(corpo.error.code).toBe("limite_excedido");
  expect(corpo.error.message).toContain("123");
});

it("usa os limites da finalidade declarada pelo módulo", async () => {
  const pessoa = await ambiente.pessoa();
  const exemplo = {
    ...MODULO_DE_TESTE,
    dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
    finalidadesDeArquivo: {
      exemplo: { tamanhoMaximo: 123, tipos: ["application/pdf"], imagem: false },
    },
  };
  const api = criarApiDeArquivos({
    ...ambiente.fontes,
    modulos: [...ambiente.fontes.modulos, exemplo],
  });
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/arquivos/pedir`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ operation_id: ambiente.novoId(), purpose: "exemplo", size: 124 }),
    }),
  );
  expect(resposta.status).toBe(400);
  expect((await resposta.json()).error.code).toBe("limite_excedido");
});

it("a conta B recebe a mesma resposta para um arquivo de A e um inexistente", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const agora = () => new Date(ambiente.relogio.agora());
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
  });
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
  const bytes = pdfSintetico();
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const enviar = (caminho: string, dados: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(dados),
      }),
    );
  const pedido = await enviar("pedir", {
    operation_id: ambiente.novoId(),
    purpose: "documento",
    name: "sintetico.pdf",
    size: bytes.byteLength,
    sha256,
  });
  expect(pedido.status).toBe(200);
  const criado = (await pedido.json()).data;
  const carregado = await simulador.atender(
    new Request(criado.upload_url, { method: "PUT", headers: criado.upload_headers, body: bytes }),
  );
  expect(carregado.status).toBe(200);
  const finalizado = await enviar("finalizar", {
    operation_id: ambiente.novoId(),
    id: criado.id,
    version_id: criado.version_id,
  });
  expect(finalizado.status).toBe(200);
  const ler = (pessoa: typeof a, id: string) =>
    api.tratar(new Request(`${ORIGEM}/api/v1/arquivos/${id}`, { headers: pessoa.cabecalhos }));
  expect((await ler(a, criado.id)).status).toBe(200);
  const alheio = await ler(b, criado.id);
  const inexistente = await ler(b, ambiente.novoId());
  expect(alheio.status).toBe(404);
  expect(inexistente.status).toBe(alheio.status);
  expect([...inexistente.headers]).toEqual([...alheio.headers]);
  expect(await inexistente.text()).toBe(await alheio.text());
});

it("o arquivo pronto não muda se a chegada for gravada de novo", async () => {
  // Nem todo fornecedor garante a gravação condicional em pedidos simultâneos: o que se lê
  // não pode depender dela.
  const pessoa = await ambiente.pessoa();
  const agora = () => new Date(ambiente.relogio.agora());
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const acessoRemocao = { accessKeyId: "REMOCAO", secretAccessKey: "segredo-de-remocao" };
  const simulador = criarSimuladorS3({ acesso, acessoRemocao, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    acessoRemocao,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
  });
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
  const bytes = pdfSintetico();
  const enviar = (caminho: string, dados: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(dados),
      }),
    );
  const pedido = await enviar("pedir", {
    operation_id: ambiente.novoId(),
    purpose: "documento",
    name: "sintetico.pdf",
    size: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  const criado = (await pedido.json()).data;
  const carregar = (corpo: Uint8Array<ArrayBuffer>) =>
    simulador.atender(
      new Request(criado.upload_url, {
        method: "PUT",
        headers: criado.upload_headers,
        body: corpo,
      }),
    );
  expect((await carregar(new Uint8Array(bytes))).status).toBe(200);
  const finalizado = await enviar("finalizar", {
    operation_id: ambiente.novoId(),
    id: criado.id,
    version_id: criado.version_id,
  });
  expect(finalizado.status).toBe(200);

  const chegada = new URL(criado.upload_url).pathname.split("/").at(-1) as string;
  await armazenamento.remover(chegada);
  const outros = new Uint8Array(bytes.byteLength).fill(65);
  expect((await carregar(outros)).status).toBe(200);

  const lido = await api.tratar(
    new Request(`${ORIGEM}/api/v1/arquivos/${criado.id}`, { headers: pessoa.cabecalhos }),
  );
  const { url } = (await lido.json()).data;
  expect(new URL(url).pathname).not.toContain(chegada);
  const arquivo = await simulador.atender(new Request(url));
  expect(new Uint8Array(await arquivo.arrayBuffer())).toEqual(new Uint8Array(bytes));
});

it.each([
  {
    descricao: "HTML disfarçado de PNG",
    conteudo: "<html>teste</html>",
    tipo: "image/png",
    imagem: true,
    resumoFalso: false,
  },
  {
    descricao: "resumo que não corresponde aos bytes",
    conteudo: "%PDF-1.4\n%%EOF\n",
    tipo: "application/pdf",
    imagem: false,
    resumoFalso: true,
  },
  {
    descricao: "prefixo de PDF com bits altos",
    conteudo: new Uint8Array([0xa5, 0xd0, 0xc4, 0xc6, 0xad, 0xb1, 0xae, 0xb4]),
    tipo: "application/pdf",
    imagem: false,
    resumoFalso: false,
  },
  {
    descricao: "prefixo de PDF sem estrutura",
    conteudo: "%PDF-1.4\ntexto que não é documento",
    tipo: "application/pdf",
    imagem: false,
    resumoFalso: false,
  },
])("recusa $descricao ao finalizar", async ({ conteudo, tipo, imagem, resumoFalso }) => {
  const pessoa = await ambiente.pessoa();
  const agora = () => new Date(ambiente.relogio.agora());
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
  });
  const exemplo = {
    ...MODULO_DE_TESTE,
    dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
    finalidadesDeArquivo: { exemplo: { tamanhoMaximo: 1024, tipos: [tipo], imagem } },
  };
  const api = criarApiDeArquivos({
    ...ambiente.fontes,
    armazenamento,
    modulos: [...ambiente.fontes.modulos, exemplo],
  });
  const bytes = typeof conteudo === "string" ? new TextEncoder().encode(conteudo) : conteudo;
  const resumo = createHash("sha256")
    .update(resumoFalso ? "outro" : bytes)
    .digest("hex");
  const enviar = (caminho: string, dados: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(dados),
      }),
    );
  const pedido = await enviar("pedir", {
    operation_id: ambiente.novoId(),
    purpose: "exemplo",
    name: "sintetico",
    size: bytes.byteLength,
    sha256: resumo,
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
  const finalizacao = await enviar("finalizar", {
    operation_id: ambiente.novoId(),
    id: criado.id,
    version_id: criado.version_id,
  });
  expect(finalizacao.status).toBe(400);
});

it("finalizações simultâneas da mesma versão não iniciam duas gravações", async () => {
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
  });
  let chamadas = 0;
  let liberar!: () => void;
  let comecou!: () => void;
  const bloqueio = new Promise<void>((resolver) => {
    liberar = resolver;
  });
  const iniciada = new Promise<void>((resolver) => {
    comecou = resolver;
  });
  const armazenamento = {
    ...base,
    gravar: async (entrada: Parameters<typeof base.gravar>[0]) => {
      chamadas += 1;
      if (chamadas === 1) comecou();
      await bloqueio;
      return base.gravar(entrada);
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
  const bytes = pdfSintetico();
  const enviar = (caminho: string, dados: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(dados),
      }),
    );
  const pedido = await enviar("pedir", {
    operation_id: ambiente.novoId(),
    purpose: "documento",
    name: "sintetico.pdf",
    size: bytes.byteLength,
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
  const dados = { operation_id: ambiente.novoId(), id: criado.id, version_id: criado.version_id };
  const primeira = enviar("finalizar", dados);
  await iniciada;
  const outra = enviar("finalizar", dados);
  const pronta = await Promise.race([
    outra,
    new Promise<null>((resolver) => setTimeout(() => resolver(null), 1000)),
  ]);
  const simultaneas = chamadas;
  liberar();
  const respostaInicial = await primeira;
  const respostaIntermediaria = pronta ?? (await outra);
  expect(pronta).not.toBeNull();
  expect(simultaneas).toBe(1);
  expect(respostaIntermediaria.status).toBe(409);
  expect((await respostaIntermediaria.json()).error.code).toBe("em_andamento");
  expect(respostaInicial.status).toBe(200);
  const repetida = await enviar("finalizar", dados);
  expect(repetida.status).toBe(200);
  expect(await repetida.json()).toEqual(await respostaInicial.json());
});

it("preserva a versão anterior quando a substituição falha e não reabre envio concluído", async () => {
  const pessoa = await ambiente.pessoa();
  const agora = () => new Date(ambiente.relogio.agora());
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
  });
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
  const ler = (id: string) =>
    api.tratar(new Request(`${ORIGEM}/api/v1/arquivos/${id}`, { headers: pessoa.cabecalhos }));
  const original = pdfSintetico();
  const dados = {
    operation_id: ambiente.novoId(),
    purpose: "documento",
    name: "relatório 👨‍👩‍👧 /\u202e sintético\\\u0001.pdf",
    size: original.byteLength,
    sha256: createHash("sha256").update(original).digest("hex"),
  };
  const pedido = await enviar("pedir", dados);
  expect(pedido.status).toBe(200);
  const criado = (await pedido.json()).data;
  expect(
    (
      await simulador.atender(
        new Request(criado.upload_url, {
          method: "PUT",
          headers: criado.upload_headers,
          body: original,
        }),
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await enviar("finalizar", {
        operation_id: ambiente.novoId(),
        id: criado.id,
        version_id: criado.version_id,
      })
    ).status,
  ).toBe(200);
  const repeticao = await enviar("pedir", dados);
  expect(repeticao.status).toBe(200);
  const repetido = (await repeticao.json()).data;
  expect(repetido.id).toBe(criado.id);
  expect(repetido.version_id).toBe(criado.version_id);
  expect(repetido.upload_url).toBeUndefined();
  const anterior = (await (await ler(criado.id)).json()).data;
  expect(anterior.name).toBe("relatório 👨‍👩‍👧  sintético.pdf");
  expect(decodeURIComponent(anterior.url)).not.toContain(anterior.name);
  const primeiraLeitura = await simulador.atender(new Request(anterior.url));
  expect(Buffer.from(await primeiraLeitura.arrayBuffer())).toEqual(Buffer.from(original));
  expect(anterior.sha256).toBe(createHash("sha256").update(original).digest("hex"));
  ambiente.relogio.avancar(60_000);
  expect((await simulador.atender(new Request(anterior.url))).status).toBe(403);
  const substituta = new Uint8Array([...original, 10]);
  const pedidoNovo = await enviar("pedir", {
    operation_id: ambiente.novoId(),
    object_id: criado.id,
    purpose: "documento",
    name: "nova.pdf",
    size: substituta.byteLength,
    sha256: createHash("sha256").update("resumo diferente").digest("hex"),
  });
  expect(pedidoNovo.status).toBe(200);
  const novo = (await pedidoNovo.json()).data;
  expect(novo.id).toBe(criado.id);
  expect(
    (
      await simulador.atender(
        new Request(novo.upload_url, {
          method: "PUT",
          headers: novo.upload_headers,
          body: substituta,
        }),
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await enviar("finalizar", {
        operation_id: ambiente.novoId(),
        id: novo.id,
        version_id: novo.version_id,
      })
    ).status,
  ).toBe(400);
  const depois = (await (await ler(criado.id)).json()).data;
  expect(depois.version_id).toBe(criado.version_id);
  expect(
    Buffer.from(await (await simulador.atender(new Request(depois.url))).arrayBuffer()),
  ).toEqual(Buffer.from(original));
});

it("uma versão finalizada depois de outra mais nova é recusada sem trocar a atual", async () => {
  const pessoa = await ambiente.pessoa();
  const agora = () => new Date(ambiente.relogio.agora());
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
  });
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
  const bytes = pdfSintetico();
  const enviar = (caminho: string, dados: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(dados),
      }),
    );
  const dados = {
    purpose: "documento",
    name: "sintetico.pdf",
    size: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  const anterior = (
    await (await enviar("pedir", { ...dados, operation_id: ambiente.novoId() })).json()
  ).data;
  const nova = (
    await (
      await enviar("pedir", { ...dados, object_id: anterior.id, operation_id: ambiente.novoId() })
    ).json()
  ).data;
  for (const envio of [anterior, nova])
    expect(
      (
        await simulador.atender(
          new Request(envio.upload_url, {
            method: "PUT",
            headers: envio.upload_headers,
            body: bytes,
          }),
        )
      ).status,
    ).toBe(200);
  expect(
    (
      await enviar("finalizar", {
        operation_id: ambiente.novoId(),
        id: nova.id,
        version_id: nova.version_id,
      })
    ).status,
  ).toBe(200);
  const atrasada = await enviar("finalizar", {
    operation_id: ambiente.novoId(),
    id: anterior.id,
    version_id: anterior.version_id,
  });
  expect(atrasada.status).toBe(409);
  const leitura = await api.tratar(
    new Request(`${ORIGEM}/api/v1/arquivos/${nova.id}`, { headers: pessoa.cabecalhos }),
  );
  expect((await leitura.json()).data.version_id).toBe(nova.version_id);
});

it.each(["leitura", "gravacao"] as const)(
  "posse vencida em %s não deixa o finalizador antigo publicar",
  async (etapa) => {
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
    });
    let chamadas = 0;
    let leituras = 0;
    let liberar!: () => void;
    let comecou!: () => void;
    const bloqueio = new Promise<void>((resolver) => {
      liberar = resolver;
    });
    const iniciada = new Promise<void>((resolver) => {
      comecou = resolver;
    });
    const armazenamento = {
      ...base,
      ler: async (chave: string) => {
        leituras += 1;
        if (etapa === "leitura" && leituras === 1) {
          comecou();
          await bloqueio;
          return null;
        }
        return base.ler(chave);
      },
      gravar: async (entrada: Parameters<typeof base.gravar>[0]) => {
        chamadas += 1;
        if (etapa === "gravacao" && chamadas === 1) {
          comecou();
          await bloqueio;
        }
        return base.gravar(entrada);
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
    const bytes = pdfSintetico();
    const enviar = (caminho: string, dados: object) =>
      api.tratar(
        new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
          method: "POST",
          headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
          body: JSON.stringify(dados),
        }),
      );
    const pedido = await enviar("pedir", {
      operation_id: ambiente.novoId(),
      purpose: "documento",
      name: "sintetico.pdf",
      size: bytes.byteLength,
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
    await iniciada;
    let retomada: Response | undefined;
    let falha: unknown;
    try {
      const posse = await ambiente.comoAdmin<{
        checking_token: string;
        checking_until: Date;
        expires_at: Date;
        not_before: Date;
      }>(
        `SELECT v.checking_token, v.checking_until, v.expires_at, q.not_before
       FROM stored_versions v JOIN storage_private.removal_queue q ON q.storage_key = v.arrival_key
       WHERE v.owner_id = $1 AND v.id = $2`,
        [pessoa.titular, criado.version_id],
      );
      const registrada = posse[0];
      expect(registrada?.checking_token).toBeTruthy();
      if (!registrada) throw new Error("Posse ausente.");
      expect(registrada.not_before.getTime()).toBeGreaterThanOrEqual(
        registrada.expires_at.getTime() + 120_000,
      );
      await ambiente.comoAdmin(
        `UPDATE stored_versions SET checking_until = statement_timestamp() - interval '1 second' WHERE owner_id = $1 AND id = $2`,
        [pessoa.titular, criado.version_id],
      );
      retomada = await enviar("finalizar", {
        operation_id: ambiente.novoId(),
        id: criado.id,
        version_id: criado.version_id,
      });
    } catch (erro) {
      falha = erro;
    } finally {
      liberar();
    }
    const atrasada = await antiga;
    if (falha) throw falha;
    expect(retomada?.status).toBe(200);
    expect(atrasada.status).toBe(409);
    const leitura = await api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${criado.id}`, { headers: pessoa.cabecalhos }),
    );
    expect((await leitura.json()).data.version_id).toBe(criado.version_id);
    const orfas = await ambiente.comoAdmin(
      `SELECT k.storage_key FROM stored_keys k
    JOIN storage_private.removal_queue q ON q.storage_key = k.storage_key
    WHERE k.owner_id = $1 AND k.version_id = $2 AND k.kind = 'final'`,
      [pessoa.titular, criado.version_id],
    );
    // Sem chegada lida, B1 não cria candidato; na gravação antiga, a chave fica na fila.
    expect(orfas).toHaveLength(etapa === "gravacao" ? 1 : 0);
  },
);

it("a leitura mostra só a versão atual enquanto a substituta está em conferência", async () => {
  const pessoa = await ambiente.pessoa();
  const outraConta = await ambiente.pessoa();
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
  });
  let chamadas = 0;
  let liberar!: () => void;
  let comecou!: () => void;
  const bloqueio = new Promise<void>((resolver) => {
    liberar = resolver;
  });
  const iniciada = new Promise<void>((resolver) => {
    comecou = resolver;
  });
  const armazenamento = {
    ...base,
    gravar: async (entrada: Parameters<typeof base.gravar>[0]) => {
      chamadas += 1;
      if (chamadas === 2) {
        comecou();
        await bloqueio;
      }
      return base.gravar(entrada);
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
  const ler = (quem: typeof pessoa, id: string) =>
    api.tratar(new Request(`${ORIGEM}/api/v1/arquivos/${id}`, { headers: quem.cabecalhos }));
  const primeiro = pdfSintetico();
  async function pedir(bytes: Uint8Array<ArrayBuffer>, object_id?: string) {
    const resposta = await enviar("pedir", {
      operation_id: ambiente.novoId(),
      purpose: "documento",
      name: "sintetico.pdf",
      size: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      ...(object_id ? { object_id } : {}),
    });
    expect(resposta.status).toBe(200);
    const criado = (await resposta.json()).data;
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
    return criado;
  }
  const anterior = await pedir(primeiro);
  expect(
    (
      await enviar("finalizar", {
        operation_id: ambiente.novoId(),
        id: anterior.id,
        version_id: anterior.version_id,
      })
    ).status,
  ).toBe(200);
  const novo = await pedir(new Uint8Array([...primeiro, 10]), anterior.id);
  const finalizacao = enviar("finalizar", {
    operation_id: ambiente.novoId(),
    id: novo.id,
    version_id: novo.version_id,
  });
  await iniciada;
  let visivel: Response | undefined;
  let alheio: Response | undefined;
  let ausente: Response | undefined;
  try {
    visivel = await ler(pessoa, anterior.id);
    alheio = await ler(outraConta, anterior.id);
    ausente = await ler(outraConta, ambiente.novoId());
  } finally {
    liberar();
  }
  const concluida = await finalizacao;
  if (!visivel || !alheio || !ausente) throw new Error("Leituras ausentes.");
  expect(visivel.status).toBe(200);
  const dados = (await visivel.json()).data;
  expect(dados.version_id).toBe(anterior.version_id);
  expect(
    Buffer.from(await (await simulador.atender(new Request(dados.url))).arrayBuffer()),
  ).toEqual(Buffer.from(primeiro));
  expect(alheio.status).toBe(404);
  expect(ausente.status).toBe(404);
  expect(await alheio.text()).toBe(await ausente.text());
  expect(concluida.status).toBe(200);
  expect((await (await ler(pessoa, anterior.id)).json()).data.version_id).toBe(novo.version_id);
});

it("regrava imagem orientada e retira a localização", async () => {
  const pessoa = await ambiente.pessoa();
  const agora = () => new Date(ambiente.relogio.agora());
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
  });
  const exemplo = {
    ...MODULO_DE_TESTE,
    dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
    finalidadesDeArquivo: {
      foto: { tamanhoMaximo: 10000000, tipos: ["image/jpeg", "image/png"], imagem: true },
    },
  };
  const api = criarApiDeArquivos({
    ...ambiente.fontes,
    armazenamento,
    modulos: [...ambiente.fontes.modulos, exemplo],
  });
  const bytes = Uint8Array.from(
    Buffer.from(
      "/9j/4QCURXhpZgAASUkqAAgAAAACABIBAwABAAAABgAAACWIBAABAAAAJgAAAAAAAAAEAAEAAgACAAAATgAAAAIABQADAAAAXAAAAAMAAgACAAAARQAAAAQABQADAAAAdAAAAAAAAAABAAAAAQAAAAIAAAABAAAAAwAAAAEAAAAEAAAAAQAAAAUAAAABAAAABgAAAAEAAAD/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAAqADAAQAAAABAAAAAwAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAAwACAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQACEQMRAD8Adf8AxG8U+Er648KaE1nDpmiyPZWqSadZ3DrBbExxq0s0LySMFUAu7MzHliSSaqf8Lm8ff897D/wU6d/8j1yPjP8A5HDXf+v+6/8ARrVzVf2h/wAQ9yD/AKF9H/wVD/5E+f8ArVX+d/ef/9k=",
      "base64",
    ),
  );
  const enviar = (caminho: string, dados: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(dados),
      }),
    );
  const pedido = await enviar("pedir", {
    operation_id: ambiente.novoId(),
    purpose: "foto",
    name: "sintetica.jpg",
    size: bytes.byteLength,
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
  const finalizada = await enviar("finalizar", {
    operation_id: ambiente.novoId(),
    id: criado.id,
    version_id: criado.version_id,
  });
  expect(finalizada.status).toBe(200);
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/arquivos/${criado.id}`, { headers: pessoa.cabecalhos }),
  );
  const dados = (await resposta.json()).data;
  const resultado = Buffer.from(
    await (await simulador.atender(new Request(dados.url))).arrayBuffer(),
  );
  expect(resultado.includes(Buffer.from("Exif\0\0"))).toBe(false);
  expect(dados.sha256).toBe(createHash("sha256").update(resultado).digest("hex"));
  let dimensoes: number[] = [];
  for (let i = 2; i + 9 < resultado.length; ) {
    if (resultado[i] !== 255) break;
    const marca = resultado[i + 1];
    if (marca === undefined || marca === 0xda || marca === 0xd9) break;
    const comprimento = resultado.readUInt16BE(i + 2);
    if ([0xc0, 0xc1, 0xc2].includes(marca)) {
      dimensoes = [resultado.readUInt16BE(i + 7), resultado.readUInt16BE(i + 5)];
      break;
    }
    i += 2 + comprimento;
  }
  expect(dimensoes).toEqual([3, 2]);
  const excessiva = readFileSync(new URL("./fixtures/imagem-acima-do-limite.png", import.meta.url));
  const png = readFileSync(new URL("./fixtures/imagem-valida.png", import.meta.url));
  const pedidoPng = await enviar("pedir", {
    operation_id: ambiente.novoId(),
    purpose: "foto",
    name: "sintetica.png",
    size: png.byteLength,
    sha256: createHash("sha256").update(png).digest("hex"),
  });
  expect(pedidoPng.status).toBe(200);
  const envioPng = (await pedidoPng.json()).data;
  expect(
    (
      await simulador.atender(
        new Request(envioPng.upload_url, {
          method: "PUT",
          headers: envioPng.upload_headers,
          body: Uint8Array.from(png),
        }),
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await enviar("finalizar", {
        operation_id: ambiente.novoId(),
        id: envioPng.id,
        version_id: envioPng.version_id,
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await (
        await api.tratar(
          new Request(`${ORIGEM}/api/v1/arquivos/${envioPng.id}`, { headers: pessoa.cabecalhos }),
        )
      ).json()
    ).data.type,
  ).toBe("image/png");
  const progressiva = readFileSync(new URL("./fixtures/imagem-progressiva.jpg", import.meta.url));
  expect(progressiva.includes(Buffer.from([0xff, 0xc2]))).toBe(true);
  const pedidoProgressivo = await enviar("pedir", {
    operation_id: ambiente.novoId(),
    purpose: "foto",
    name: "progressiva.jpg",
    size: progressiva.length,
    sha256: createHash("sha256").update(progressiva).digest("hex"),
  });
  expect(pedidoProgressivo.status).toBe(200);
  const envioProgressivo = (await pedidoProgressivo.json()).data;
  expect(
    (
      await simulador.atender(
        new Request(envioProgressivo.upload_url, {
          method: "PUT",
          headers: envioProgressivo.upload_headers,
          body: Uint8Array.from(progressiva),
        }),
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await enviar("finalizar", {
        operation_id: ambiente.novoId(),
        id: envioProgressivo.id,
        version_id: envioProgressivo.version_id,
      })
    ).status,
  ).toBe(200);
  const marcador = Buffer.from("marcador-inerte-sintetico");
  const comCauda = Uint8Array.from(Buffer.concat([progressiva, marcador]));
  const pedidoCauda = await enviar("pedir", {
    operation_id: ambiente.novoId(),
    purpose: "foto",
    name: "camera.jpg",
    size: comCauda.length,
    sha256: createHash("sha256").update(comCauda).digest("hex"),
  });
  expect(pedidoCauda.status).toBe(200);
  const envioCauda = (await pedidoCauda.json()).data;
  expect(
    (
      await simulador.atender(
        new Request(envioCauda.upload_url, {
          method: "PUT",
          headers: envioCauda.upload_headers,
          body: comCauda,
        }),
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await enviar("finalizar", {
        operation_id: ambiente.novoId(),
        id: envioCauda.id,
        version_id: envioCauda.version_id,
      })
    ).status,
  ).toBe(200);
  const leituraCauda = (
    await (
      await api.tratar(
        new Request(`${ORIGEM}/api/v1/arquivos/${envioCauda.id}`, { headers: pessoa.cabecalhos }),
      )
    ).json()
  ).data;
  const regravada = Buffer.from(
    await (await simulador.atender(new Request(leituraCauda.url))).arrayBuffer(),
  );
  expect(regravada.includes(marcador)).toBe(false);
  expect(regravada.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]));
  for (const [indice, invalida] of [
    bytes.slice(0, bytes.length - 100),
    Uint8Array.from([...bytes.slice(0, bytes.length - 100), 0xff, 0xd9]),
    png.subarray(0, png.length - 12),
    excessiva,
  ].entries()) {
    const nova = await enviar("pedir", {
      operation_id: ambiente.novoId(),
      purpose: "foto",
      name: "sintetica",
      size: invalida.byteLength,
      sha256: createHash("sha256").update(invalida).digest("hex"),
    });
    expect(nova.status).toBe(200);
    const envio = (await nova.json()).data;
    expect(
      (
        await simulador.atender(
          new Request(envio.upload_url, {
            method: "PUT",
            headers: envio.upload_headers,
            body: Uint8Array.from(invalida),
          }),
        )
      ).status,
    ).toBe(200);
    const recusada = await enviar("finalizar", {
      operation_id: ambiente.novoId(),
      id: envio.id,
      version_id: envio.version_id,
    });
    expect(recusada.status, `entrada inválida ${indice}`).toBe(400);
  }
});

it.each([
  {
    descricao: "sem conferência adicional",
    instalar: false,
    permitir: true,
    valido: true,
    status: 200,
    estado: "ready",
    chamadas: 0,
  },
  {
    descricao: "com veto adicional",
    instalar: true,
    permitir: false,
    valido: true,
    status: 400,
    estado: "invalid",
    chamadas: 1,
  },
  {
    descricao: "com conteúdo inválido e conferência permissiva",
    instalar: true,
    permitir: true,
    valido: false,
    status: 400,
    estado: "invalid",
    chamadas: 0,
  },
])("a publicação $descricao mantém as conferências do arquivo", async (caso) => {
  const pessoa = await ambiente.pessoa();
  const agora = () => new Date(ambiente.relogio.agora());
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
  });
  const conferirPublicacao = vi.fn(async () => caso.permitir);
  const modulo = {
    ...MODULO_DE_TESTE,
    dadosDaConta: {
      exportar: async () => ({}),
      excluir: async () => {},
      excluirDoTitular: async () => {},
    },
    finalidadesDeArquivo: {
      exemplo: {
        tamanhoMaximo: 1024,
        tipos: ["application/pdf"],
        imagem: false,
        ...(caso.instalar && { conferirPublicacao }),
      },
    },
  };
  const api = criarApiDeArquivos({
    ...ambiente.fontes,
    armazenamento,
    modulos: [...ambiente.fontes.modulos, modulo],
  });
  const bytes = caso.valido ? pdfSintetico() : new TextEncoder().encode("conteudo que não é PDF");
  const enviar = (acao: string, corpo: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${acao}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(corpo),
      }),
    );
  const pedido = await enviar("pedir", {
    operation_id: ambiente.novoId(),
    purpose: "exemplo",
    name: "sintetico.pdf",
    size: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  expect(pedido.status).toBe(200);
  const { data } = (await pedido.json()) as {
    data: {
      id: string;
      version_id: string;
      upload_url: string;
      upload_headers: Record<string, string>;
    };
  };
  expect(
    (
      await simulador.atender(
        new Request(data.upload_url, { method: "PUT", headers: data.upload_headers, body: bytes }),
      )
    ).status,
  ).toBe(200);
  const resposta = await enviar("finalizar", {
    operation_id: ambiente.novoId(),
    id: data.id,
    version_id: data.version_id,
  });
  expect(resposta.status).toBe(caso.status);
  expect(conferirPublicacao).toHaveBeenCalledTimes(caso.chamadas);
  expect(
    await ambiente.comoAdmin("SELECT status FROM stored_versions WHERE owner_id = $1 AND id = $2", [
      pessoa.titular,
      data.version_id,
    ]),
  ).toEqual([{ status: caso.estado }]);
  const [objeto] = await ambiente.comoAdmin<{ current_version_id: string | null }>(
    "SELECT current_version_id FROM stored_objects WHERE owner_id = $1 AND id = $2",
    [pessoa.titular, data.id],
  );
  expect(objeto?.current_version_id).toBe(caso.valido && caso.permitir ? data.version_id : null);
});

it("conta nova reserva cota de arquivos sem cobrar reenvio e a conta antiga não é limitada", async () => {
  const pessoa = await ambiente.pessoa();
  await ambiente.comoAdmin(
    "UPDATE accounts SET created_at = clock_timestamp() WHERE owner_id = $1",
    [pessoa.titular],
  );
  const agora = () => new Date(ambiente.relogio.agora());
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
  });
  const exemplo = {
    ...MODULO_DE_TESTE,
    dadosDaConta: {
      exportar: async () => ({}),
      excluir: async () => {},
      excluirDoTitular: async () => {},
    },
    finalidadesDeArquivo: {
      exemplo: { tamanhoMaximo: 123, tipos: ["application/pdf"], imagem: false },
    },
  };
  const api = criarApiDeArquivos({
    ...ambiente.fontes,
    armazenamento,
    modulos: [...ambiente.fontes.modulos, exemplo],
    cotasDeContaNova: () => ({ dias: 7, gravacoesPorDia: 1000, arquivosBytes: 10 }),
  });
  const corpo = () => ({
    operation_id: ambiente.novoId(),
    purpose: "exemplo",
    name: "sintetico.pdf",
    size: 6,
    sha256: "a".repeat(64),
  });
  const pedir = (dados: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/pedir`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(dados),
      }),
    );
  const primeiro = corpo();
  expect((await pedir(primeiro)).status).toBe(200);
  expect((await pedir(primeiro)).status).toBe(200);
  expect((await pedir(corpo())).status).toBe(429);
  await ambiente.comoAdmin(
    "UPDATE accounts SET created_at = clock_timestamp() - interval '8 days' WHERE owner_id = $1",
    [pessoa.titular],
  );
  expect((await pedir(corpo())).status).toBe(200);
});
