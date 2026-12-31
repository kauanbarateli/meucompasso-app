import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import {
  type ConfiguracaoS3,
  criarArmazenamentoS3,
  LIMITES_DE_ARQUIVOS,
} from "../armazenamento.ts";
import { criarSimuladorS3 } from "../simulador-armazenamento.ts";

async function provarArmazenamento(configuracao: ConfiguracaoS3) {
  const adaptador = criarArmazenamentoS3(configuracao);
  const chave = `prova-op06-${randomUUID()}`;
  const nome = "Relatório de São Paulo.pdf";
  const conteudo = "%PDF-1.4\n% Prova sintética\n%%EOF\n";
  const arquivo = new File([conteudo], nome, { type: "application/pdf" });
  const leitura = { chave, tipo: arquivo.type, imagemReprocessada: false };
  const envio = await adaptador.pedirEnvio({ chave, tamanho: arquivo.size });
  const enviarDireto = (corpo: File) =>
    configuracao.enviar(
      new Request(envio.url, { method: "PUT", headers: envio.cabecalhos, body: corpo }),
    );

  try {
    let inicio = performance.now();
    const enviada = await enviarDireto(arquivo);
    const envioMs = performance.now() - inicio;
    expect(enviada.ok).toBe(true);
    await enviada.body?.cancel();

    const repetida = await enviarDireto(arquivo);
    expect(repetida.status).toBe(412);
    await repetida.body?.cancel();

    const endereco = await adaptador.enderecoLeitura(leitura);
    const url = new URL(endereco);
    expect(url.searchParams.get("X-Amz-Expires")).toBe(String(LIMITES_DE_ARQUIVOS.leituraSegundos));
    // O usuário guarda o nome e o aplica no download. A origem só recebe uma chave opaca.
    expect(decodeURIComponent(url.pathname)).not.toContain(nome);
    expect([...url.searchParams.values()].some((valor) => valor.includes(nome))).toBe(false);
    inicio = performance.now();
    const resposta = await configuracao.enviar(new Request(endereco));
    expect(resposta.ok).toBe(true);
    const bytes = await resposta.arrayBuffer();
    const leituraMs = performance.now() - inicio;
    expect(resposta.headers.get("content-type")).toBe("application/pdf");
    expect(resposta.headers.get("content-disposition")).toMatch(/^attachment\b/i);
    expect(resposta.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new TextDecoder().decode(bytes)).toBe(conteudo);
    expect(arquivo.name).toBe(nome);

    const assinadorVencido = criarArmazenamentoS3({
      ...configuracao,
      agora: () => new Date(configuracao.agora().getTime() - 120_000),
    });
    const enderecoVencido = await assinadorVencido.enderecoLeitura(leitura);
    const negada = await configuracao.enviar(new Request(enderecoVencido));
    expect(negada.status).toBe(403);
    await negada.body?.cancel();

    await adaptador.remover(chave);
    expect(await adaptador.ler(chave)).toBeNull();
    return { envio_ms: Math.round(envioMs), leitura_ms: Math.round(leituraMs) };
  } finally {
    // A chave foi gerada pelo próprio teste. A remoção pode ser repetida mesmo se o teste falhar.
    await adaptador.remover(chave);
  }
}

test("o simulador S3 aceita envio direto e leitura breve, protege o nome e remove a chave", async () => {
  const acesso = { accessKeyId: "prova-escrita", secretAccessKey: "escrita-sintetica" };
  const acessoRemocao = { accessKeyId: "prova-remocao", secretAccessKey: "remocao-sintetica" };
  const agora = () => new Date("2026-12-26T12:00:00Z");
  const simulador = criarSimuladorS3({ acesso, acessoRemocao, agora });
  await provarArmazenamento({
    acesso,
    acessoRemocao,
    origem: "https://armazenamento.invalid",
    regiao: "teste",
    bucket: "op06-ensaio-local",
    agora,
    enviar: simulador.atender,
    cabecalhosSeguros: true,
  });
});

function configuracaoDoEnsaio(): ConfiguracaoS3 {
  function exigir(nome: string) {
    const valor = process.env[nome];
    if (!valor) throw new Error(`Falta ${nome} no ambiente do processo de ensaio.`);
    return valor;
  }

  const origem = exigir("OP06_S3_ORIGEM");
  const bucket = exigir("OP06_S3_BUCKET");
  const acesso = {
    accessKeyId: exigir("OP06_S3_CHAVE"),
    secretAccessKey: exigir("OP06_S3_SEGREDO"),
  };
  const acessoRemocao = {
    accessKeyId: exigir("OP06_S3_REMOCAO_CHAVE"),
    secretAccessKey: exigir("OP06_S3_REMOCAO_SEGREDO"),
  };
  const regiao = exigir("OP06_S3_REGIAO");
  if (!URL.canParse(origem)) throw new Error("A variável OP06_S3_ORIGEM não é um endereço válido.");
  const url = new URL(origem);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    !/^op06-ensaio-[a-z0-9-]+$/.test(bucket) ||
    acesso.accessKeyId === acessoRemocao.accessKeyId
  )
    throw new Error("Use uma origem HTTPS, um bucket op06-ensaio-* e credenciais separadas.");

  return {
    acesso,
    acessoRemocao,
    origem,
    regiao,
    bucket,
    agora: () => new Date(),
    cabecalhosSeguros: true,
    async enviar(pedido) {
      try {
        return await fetch(pedido, {
          redirect: "error",
          signal: AbortSignal.any([pedido.signal, AbortSignal.timeout(8_000)]),
        });
      } catch {
        throw new Error("O serviço de armazenamento não respondeu ao pedido de ensaio.");
      }
    },
  };
}

test.skipIf(process.env.OP06_S3_AUTORIZADO !== "1")(
  "serviço real: só em bucket descartável, com autorização e credenciais próprias",
  async () => {
    const tempos = await provarArmazenamento(configuracaoDoEnsaio());
    console.log("OP-06", tempos);
  },
  60_000,
);
