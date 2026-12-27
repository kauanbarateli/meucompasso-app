import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { criarArquivosNoServidor } from "@app/arquivos/servidor";
import { criarArmazenamentoEmMemoria } from "@app/conectores/armazenamento";
import { aceitar } from "@app/conta/servidor";
import { criarApiDeArquivos } from "@app/servidor/arquivos";
import { criarApiDeExportacao, criarExportacao } from "@app/servidor/exportacao";
import { criarExecutor } from "@app/servidor/trabalhos";
import { abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, comConfigurados, MODULOS } from "../servidor/montagem.ts";

let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
});
afterAll(() => ambiente?.fechar());

async function montar() {
  const pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  const guarda = criarArmazenamentoEmMemoria({ agora: () => new Date(ambiente.relogio.agora()) });
  const lerOriginal = guarda.ler.bind(guarda);
  const ler = vi.spyOn(guarda, "ler");
  const fontes = { ...ambiente.fontes, armazenamento: guarda };
  const arquivos = criarApiDeArquivos(fontes);
  const pacote = criarExportacao(fontes, {
    armazenamento: guarda,
    exclusoes: [],
    loteDeArquivos: 1,
  });
  const tratar = criarApiDeExportacao(fontes, { confirmarSenha: async () => true }, pacote);
  const configurados = criarArquivosNoServidor({ banco: ambiente.banco, armazenamento: guarda });
  const executor = criarExecutor({
    ...fontes,
    modulos: comConfigurados(MODULOS, [pacote.modulo, configurados]),
  });

  function pedido(caminho: string, dados?: object) {
    return new Request(new URL(caminho, ORIGEM), {
      method: dados ? "POST" : "GET",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      ...(dados && { body: JSON.stringify(dados) }),
    });
  }

  async function gravar(comando: string, dados: Parameters<Pessoa["comando"]>[1]) {
    const { corpo } = await pessoa.comando(comando, dados);
    expect(corpo.receipt.result).toBe("applied");
    return corpo.receipt.entity_id;
  }

  async function enviar(name: string, parent_id: string | null) {
    const bytes = Buffer.from("%PDF-1.4\nArquivo sintético\n%%EOF\n");
    const reserva = await arquivos.tratar(
      pedido("/api/v1/arquivos/pedir", {
        operation_id: ambiente.novoId(),
        purpose: "drive_pdf",
        name,
        size: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      }),
    );
    expect(reserva.status).toBe(200);
    const { data } = await reserva.json();
    await gravar("registrarEnvioDoDrive", {
      entity_id: data.id,
      changes: { name: { next: name }, parent_id: { next: parent_id } },
    });
    await guarda.atender(
      new Request(data.upload_url, {
        method: "PUT",
        headers: data.upload_headers,
        body: Uint8Array.from(bytes),
      }),
    );
    const finalizada = await arquivos.tratar(
      pedido("/api/v1/arquivos/finalizar", {
        operation_id: ambiente.novoId(),
        id: data.id,
        version_id: data.version_id,
      }),
    );
    expect(finalizada.status).toBe(200);
    const [linha] = await ambiente.comoAdmin<{ final_key: string }>(
      "SELECT final_key FROM stored_versions WHERE owner_id = $1 AND id = $2",
      [pessoa.titular, data.version_id],
    );
    if (!linha) throw new Error("Versão sintética ausente.");
    return { id: data.id as string, versao: data.version_id as string, chave: linha.final_key };
  }

  const situacao = async () => {
    const resposta = await tratar(pedido("/api/v1/exportacao"));
    expect(resposta.status).toBe(200);
    return ((await resposta.json()) as { data: { status: string; parts: { url: string }[] } }).data;
  };

  async function abrirCopia() {
    const { status, parts } = await situacao();
    expect(status).toBe("ready");
    const entradas = new Map<string, string>();
    for (const { url } of parts) {
      const resposta = await tratar(pedido(url));
      expect(resposta.status).toBe(200);
      const tar = Buffer.from(await resposta.arrayBuffer());
      for (let pos = 0; pos < tar.length && tar[pos]; ) {
        const nome = tar.toString("ascii", pos, pos + 100).split("\0")[0] ?? "";
        const tamanho = Number.parseInt(tar.toString("ascii", pos + 124, pos + 136), 8);
        const inicio = pos + 512;
        entradas.set(nome, tar.toString("utf8", inicio, inicio + tamanho));
        pos = inicio + Math.ceil(tamanho / 512) * 512;
      }
    }
    return entradas;
  }

  async function pedirCopia() {
    expect(
      (await tratar(pedido("/api/v1/exportacao", { password: "prova sintética" }))).status,
    ).toBe(200);
  }
  return {
    pessoa,
    enviar,
    gravar,
    pedirCopia,
    abrirCopia,
    situacao,
    executor,
    guarda,
    ler,
    lerOriginal,
  };
}

it("esvazia a lixeira durante a montagem sem perder a cópia nem ler a versão apagada", async () => {
  const prova = await montar();
  const primeiro = await prova.enviar("Fica.pdf", null);
  const apagado = await prova.enviar("Nome que não vai no aviso.pdf", null);
  prova.ler.mockImplementation(async (chave) => {
    if (chave === primeiro.chave) {
      await prova.gravar("excluirItemDoDrive", { entity_id: apagado.id, observed_version: 1 });
      await prova.gravar("esvaziarLixeiraDoDrive", { entity_id: apagado.id, observed_version: 2 });
      await prova.guarda.remover(apagado.chave);
    }
    return prova.lerOriginal(chave);
  });
  await prova.pedirCopia();
  await prova.executor.executar();
  const entradas = await prova.abrirCopia();
  const aviso = entradas.get("LEIA-ME.txt");
  expect(aviso).toContain("Versões de arquivos excluídas durante a montagem: 1.");
  expect(aviso).not.toContain("Nome que não vai no aviso");
  expect(prova.ler).not.toHaveBeenCalledWith(apagado.chave);
  expect(entradas.has(`dados/arquivo-${apagado.versao}.json`)).toBe(false);
  expect(entradas.has(`dados/arquivo-${primeiro.versao}.json`)).toBe(true);
});

it("continua tratando bytes ausentes de uma versão ainda no banco como falha", async () => {
  const prova = await montar();
  const enviado = await prova.enviar("Bytes ausentes.pdf", null);
  await prova.guarda.remover(enviado.chave);
  await prova.pedirCopia();
  await prova.executor.executar();
  expect(prova.ler).toHaveBeenCalledWith(enviado.chave);
  expect((await prova.situacao()).status).toBe("preparing");
  const [trabalho] = await ambiente.comoAdmin<{ attempts: number }>(
    "SELECT max(attempts)::integer AS attempts FROM jobs WHERE owner_id = $1 AND kind = 'exportacao' AND status = 'pending'",
    [prova.pessoa.titular],
  );
  expect(trabalho?.attempts).toBe(1);
});

it("mostra o nome atual e o caminho de pastas e abre o arquivo correspondente em Arquivos", async () => {
  const prova = await montar();
  const casa = await prova.gravar("criarPasta", {
    changes: { name: { next: "Casa & família" }, parent_id: { next: null } },
  });
  const contratos = await prova.gravar("criarPasta", {
    changes: { name: { next: "Contratos" }, parent_id: { next: casa } },
  });
  const enviado = await prova.enviar("Scan.pdf", contratos);
  await prova.gravar("editarItemDoDrive", {
    entity_id: enviado.id,
    observed_version: 1,
    changes: { name: { seen: "Scan.pdf", next: "Contrato do aluguel.pdf" } },
  });
  await prova.pedirCopia();
  await prova.executor.executar();
  const entradas = await prova.abrirCopia();
  const drive = entradas.get("leitura/organizacao-do-drive.html") ?? "";
  expect(drive).toContain("Contrato do aluguel.pdf");
  expect(drive).toContain("Casa &amp; família / Contratos");
  const link = drive.match(/href="(arquivo-[a-z0-9-]+\.html)"[^>]*>Abrir em Arquivos<\/a>/)?.[1];
  expect(link).toBeDefined();
  expect(entradas.get(`leitura/${link}`)).toContain("Contrato do aluguel.pdf");
  expect(entradas.get(`leitura/${link}`)).toContain(`-${enviado.versao}.pdf">Baixar arquivo</a>`);
  expect(entradas.get(`leitura/${link}`)).not.toContain(`-${enviado.versao}.pdf</a>`);
  expect(entradas.get("leitura/arquivos.html")).not.toContain("Identificador da versão");
  expect(entradas.get(`dados/arquivo-${enviado.versao}.json`)).toContain(enviado.versao);
  const destino = process.env.COR3_LG01_CAPTURAS;
  if (destino) {
    for (const [nome, conteudo] of entradas) {
      if (!nome.endsWith(".html")) continue;
      const caminho = join(destino, nome);
      await mkdir(dirname(caminho), { recursive: true });
      await writeFile(caminho, conteudo);
    }
  }
});

it("inclui transcrição e publicação na cópia da conta sem expor outra conta", async () => {
  const prova = await montar();
  const outra = await ambiente.pessoa();
  const documentoA = ambiente.novoId();
  const documentoB = ambiente.novoId();
  const publicacaoA = ambiente.novoId();
  const publicacaoB = ambiente.novoId();
  for (const [titular, documento, publicacao, texto] of [
    [prova.pessoa.titular, documentoA, publicacaoA, "Fala sintética de A"],
    [outra.titular, documentoB, publicacaoB, "Fala sintética de B"],
  ]) {
    await ambiente.comoAdmin(
      "INSERT INTO drive_entries (owner_id, id, name, modified_at, channel) VALUES ($1, $2, 'Reunião sintética', now(), 'timbro')",
      [titular, documento],
    );
    await ambiente.comoAdmin(
      "INSERT INTO drive_transcripts (owner_id, id, content, stored_size) VALUES ($1, $2, $3::jsonb, 100)",
      [titular, documento, JSON.stringify({ utterances: [{ text: texto }] })],
    );
    await ambiente.comoAdmin(
      `INSERT INTO meeting_publications (owner_id, id, session_id, client_id, notice_version, authorized_at, document_id, digest)
       VALUES ($1, $2, $3, 'cliente-sintetico', '1', now(), $4, decode(repeat('ab', 32), 'hex'))`,
      [titular, publicacao, ambiente.novoId(), documento],
    );
  }
  await prova.pedirCopia();
  await prova.executor.executar();
  const entradas = await prova.abrirCopia();
  const textos = [...entradas.values()].join("\n");
  expect(textos).toContain("Fala sintética de A");
  expect(textos).not.toContain("Fala sintética de B");
  const registros = [...entradas.entries()]
    .filter(([nome]) => nome.startsWith("dados/") && nome.endsWith(".json"))
    .map(([, conteudo]) => JSON.parse(conteudo));
  expect(registros).toContainEqual(
    expect.objectContaining({
      modulo: "arquivos",
      tipo: "transcricoes",
      registro: expect.objectContaining({
        id: documentoA,
        content: { utterances: [{ text: "Fala sintética de A" }] },
      }),
    }),
  );
  expect(registros).toContainEqual(
    expect.objectContaining({
      modulo: "reunioes",
      tipo: "publicacoes",
      registro: expect.objectContaining({ id: publicacaoA, document_id: documentoA }),
    }),
  );
  expect(registros).toContainEqual(
    expect.objectContaining({
      modulo: "arquivos",
      tipo: "itens-do-drive",
      registro: expect.objectContaining({ id: documentoA, kind: "file", origin: "timbro" }),
    }),
  );
  expect(textos).not.toContain(publicacaoB);
  expect(textos).not.toContain(documentoB);
});
