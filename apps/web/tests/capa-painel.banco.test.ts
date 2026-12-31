import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { criarArmazenamentoEmMemoria } from "@app/conectores/armazenamento";
import { contaComArquivos, contaNoServidor, excluirDoTitular } from "@app/conta/servidor";
import { criarApiDeArquivos } from "@app/servidor/arquivos";
import { abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";

const COM_ARQUIVOS = contaComArquivos(contaNoServidor);
let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: COM_ARQUIVOS, modulos: [COM_ARQUIVOS] });
});
afterAll(() => ambiente?.fechar());

it("só aplica uma capa pronta da própria conta e conserva a anterior numa falha", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const armazenamento = criarArmazenamentoEmMemoria({
    agora: () => new Date(ambiente.relogio.agora()),
  });
  const api = criarApiDeArquivos({ ...ambiente.fontes, armazenamento });
  const bytes = readFileSync(new URL("./fixtures/imagem-larga.png", import.meta.url));
  const enviar = (pessoa: Pessoa, caminho: string, corpo: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(corpo),
      }),
    );
  const reservado = await enviar(a, "pedir", {
    operation_id: ambiente.novoId(),
    purpose: "capa_painel",
    name: "capa.png",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  expect(reservado.status).toBe(200);
  const objeto = (await reservado.json()).data;
  const inicial = (await a.consulta("capaDoPainel")).corpo.data;
  const novo = { image_id: objeto.id, focus_x: 7500, focus_y: 5000 };
  const aplicar = (pessoa: Pessoa, anterior: typeof inicial, capa: typeof novo) =>
    pessoa.comando("alterarCapaDoPainel", {
      entity_id: pessoa.titular,
      observed_version: anterior.version,
      changes: { cover: { seen: anterior.cover, next: capa } },
    });
  expect((await aplicar(a, inicial, novo)).corpo.receipt.result).toBe("rejected");
  expect(
    (
      await armazenamento.atender(
        new Request(objeto.upload_url, {
          method: "PUT",
          headers: objeto.upload_headers,
          body: Uint8Array.from(bytes),
        }),
      )
    ).ok,
  ).toBe(true);
  expect(
    (
      await enviar(a, "finalizar", {
        operation_id: ambiente.novoId(),
        id: objeto.id,
        version_id: objeto.version_id,
      })
    ).status,
  ).toBe(200);
  const deB = (await b.consulta("capaDoPainel")).corpo.data;
  expect((await aplicar(b, deB, novo)).corpo.receipt.result).toBe("rejected");
  expect((await aplicar(a, inicial, novo)).corpo.receipt.result).toBe("applied");
  const lida = (await a.consulta("capaDoPainel")).corpo.data;
  expect(lida.cover).toEqual(novo);
  expect((await b.consulta("capaDoPainel")).corpo.data.cover.image_id).toBeNull();
  const semPermissao = await api.tratar(
    new Request(`${ORIGEM}/api/v1/arquivos/${objeto.id}`, { headers: b.cabecalhos }),
  );
  expect(semPermissao.status).toBe(404);
  const indisponivel = { ...novo, image_id: ambiente.novoId() };
  expect((await aplicar(a, lida, indisponivel)).corpo.receipt.result).toBe("rejected");
  expect((await a.consulta("capaDoPainel")).corpo.data.cover).toEqual(novo);
});

it("recusa na origem uma imagem menor que 1.224 pixels de largura", async () => {
  const a = await ambiente.pessoa();
  const armazenamento = criarArmazenamentoEmMemoria({
    agora: () => new Date(ambiente.relogio.agora()),
  });
  const api = criarApiDeArquivos({ ...ambiente.fontes, armazenamento });
  const bytes = readFileSync(new URL("./fixtures/imagem-valida.png", import.meta.url));
  const enviar = (caminho: string, corpo: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(corpo),
      }),
    );
  const pedido = await enviar("pedir", {
    operation_id: ambiente.novoId(),
    purpose: "capa_painel",
    name: "pequena.png",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  const objeto = (await pedido.json()).data;
  expect(
    (
      await armazenamento.atender(
        new Request(objeto.upload_url, {
          method: "PUT",
          headers: objeto.upload_headers,
          body: Uint8Array.from(bytes),
        }),
      )
    ).ok,
  ).toBe(true);
  const resultado = await enviar("finalizar", {
    operation_id: ambiente.novoId(),
    id: objeto.id,
    version_id: objeto.version_id,
  });
  expect(resultado.ok).toBe(false);
  expect((await a.consulta("capaDoPainel")).corpo.data.cover.image_id).toBeNull();
});

it("exporta a capa e exclui somente os arquivos da conta solicitada", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const imagens = [ambiente.novoId(), ambiente.novoId()] as const;
  for (const [indice, pessoa] of [a, b].entries()) {
    await ambiente.banco.comoPessoa(pessoa.titular, async (banco) => {
      await sql`INSERT INTO stored_objects(owner_id, id, purpose, original_name, created_at)
        VALUES (${pessoa.titular}, ${imagens[indice]}, 'capa_painel', 'sintetica.png', now())`.execute(
        banco,
      );
      await sql`UPDATE account_profiles SET panel_cover_id = ${imagens[indice]}, panel_focus_x = 2500,
        panel_focus_y = 7500 WHERE owner_id = ${pessoa.titular}`.execute(banco);
    });
  }
  const exportado = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    contaNoServidor.dadosDaConta.exportar({ banco, titular: a.titular } as never),
  );
  expect(exportado).toMatchObject({
    perfil: {
      panel_cover_choice: "foto_propria",
      panel_cover_id: imagens[0],
      panel_focus_x: 2500,
      panel_focus_y: 7500,
    },
  });
  expect(JSON.stringify(exportado)).not.toContain(imagens[1]);
  await ambiente.banco.comoPessoa(a.titular, (banco) =>
    excluirDoTitular({ banco, titular: a.titular }),
  );
  const arquivos = await ambiente.comoAdmin<{ id: string }>(
    "SELECT id FROM stored_objects WHERE id IN ($1, $2)",
    [...imagens],
  );
  expect(arquivos).toEqual([{ id: imagens[1] }]);
  expect((await b.consulta("capaDoPainel")).corpo.data.cover.image_id).toBe(imagens[1]);
});

/* A imagem do topo escolhida (ADR 0143): gravura 1, gravura 2, sem imagem ou foto própria. */

const PAISAGEM = { image_id: null, focus_x: 5000, focus_y: 5000 };

/** Envia uma imagem de capa pela API de arquivos e devolve o identificador dela. */
function envios() {
  const armazenamento = criarArmazenamentoEmMemoria({
    agora: () => new Date(ambiente.relogio.agora()),
  });
  const api = criarApiDeArquivos({ ...ambiente.fontes, armazenamento });
  const bytes = readFileSync(new URL("./fixtures/imagem-larga.png", import.meta.url));
  const pedir = (pessoa: Pessoa, caminho: string, corpo: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(corpo),
      }),
    );
  return {
    /** 200 enquanto o arquivo existe e é desta conta. */
    baixar: async (pessoa: Pessoa, id: string) =>
      (
        await api.tratar(
          new Request(`${ORIGEM}/api/v1/arquivos/${id}`, { headers: pessoa.cabecalhos }),
        )
      ).status,
    async enviar(pessoa: Pessoa): Promise<string> {
      const reservado = await pedir(pessoa, "pedir", {
        operation_id: ambiente.novoId(),
        purpose: "capa_painel",
        name: "capa.png",
        size: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
      const objeto = (await reservado.json()).data;
      const posto = await armazenamento.atender(
        new Request(objeto.upload_url, {
          method: "PUT",
          headers: objeto.upload_headers,
          body: Uint8Array.from(bytes),
        }),
      );
      expect(posto.ok).toBe(true);
      const fim = await pedir(pessoa, "finalizar", {
        operation_id: ambiente.novoId(),
        id: objeto.id,
        version_id: objeto.version_id,
      });
      expect(fim.status).toBe(200);
      return objeto.id;
    },
  };
}

const ler = async (pessoa: Pessoa) => (await pessoa.consulta("capaDoPainel")).corpo.data;
type Capa = Awaited<ReturnType<typeof ler>>;

const mandar = async (pessoa: Pessoa, nome: string, lida: Capa, changes: object) =>
  (
    await pessoa.comando(nome, {
      entity_id: pessoa.titular,
      observed_version: lida.version,
      changes,
    })
  ).corpo.receipt;
const escolher = (pessoa: Pessoa, lida: Capa, choice: string) =>
  mandar(pessoa, "escolherCapaDoPainel", lida, { choice: { seen: lida.choice, next: choice } });
const apagar = (pessoa: Pessoa, lida: Capa) =>
  mandar(pessoa, "apagarFotoDaCapa", lida, {
    photo_id: { seen: lida.photo?.image_id ?? null, next: null },
  });
/** O comando das telas de antes: a imagem que aparece, por inteiro. */
const enquadrar = (pessoa: Pessoa, lida: Capa, cover: object) =>
  mandar(pessoa, "alterarCapaDoPainel", lida, { cover: { seen: lida.cover, next: cover } });

const guardada = async (pessoa: Pessoa) =>
  (
    await ambiente.comoAdmin(
      `SELECT panel_cover_choice, panel_cover_id, panel_focus_x, panel_focus_y
         FROM account_profiles WHERE owner_id = $1`,
      [pessoa.titular],
    )
  )[0];

it("conta de antes: sem foto fica com a gravura 1, com foto continua com ela", async () => {
  const sem = await ambiente.pessoa();
  expect(await ler(sem)).toMatchObject({
    cover: PAISAGEM,
    choice: "gravura_1",
    photo: null,
    photo_available: true,
  });

  // Como ficava antes de a escolha existir: a foto gravada e nenhuma escolha.
  const com = await ambiente.pessoa();
  const id = await envios().enviar(com);
  await ambiente.comoAdmin(
    `UPDATE account_profiles SET panel_cover_id = $2, panel_focus_x = 2500, panel_focus_y = 7500
      WHERE owner_id = $1`,
    [com.titular, id],
  );
  const foto = { image_id: id, focus_x: 2500, focus_y: 7500 };
  expect(await ler(com)).toMatchObject({ cover: foto, choice: "foto_propria", photo: foto });
  expect(await guardada(com)).toMatchObject({ panel_cover_choice: null });
});

it("trocar para gravura ou sem imagem guarda a foto e o enquadramento", async () => {
  const a = await ambiente.pessoa();
  const arquivos = envios();
  const id = await arquivos.enviar(a);
  const foto = { image_id: id, focus_x: 7500, focus_y: 2500 };
  expect((await enquadrar(a, await ler(a), foto)).result).toBe("applied");
  expect(await ler(a)).toMatchObject({ cover: foto, choice: "foto_propria" });

  for (const choice of ["gravura_1", "sem_imagem", "gravura_2"]) {
    expect((await escolher(a, await ler(a), choice)).result).toBe("applied");
    expect(await ler(a)).toMatchObject({ cover: PAISAGEM, choice, photo: foto });
    expect(await arquivos.baixar(a, id)).toBe(200);
  }
  const exportado = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    contaNoServidor.dadosDaConta.exportar({ banco, titular: a.titular } as never),
  );
  expect(exportado).toMatchObject({
    perfil: {
      panel_cover_choice: "gravura_2",
      panel_cover_id: id,
      panel_focus_x: 7500,
      panel_focus_y: 2500,
    },
  });
  expect((await escolher(a, await ler(a), "foto_propria")).result).toBe("applied");
  expect(await ler(a)).toMatchObject({ cover: foto, choice: "foto_propria", photo: foto });

  // "Restaurar", na tela de antes, volta para a gravura 1 sem apagar nada.
  expect((await enquadrar(a, await ler(a), PAISAGEM)).result).toBe("applied");
  expect(await ler(a)).toMatchObject({ cover: PAISAGEM, choice: "gravura_1", photo: foto });
  expect(await guardada(a)).toEqual({
    panel_cover_choice: "gravura_1",
    panel_cover_id: id,
    panel_focus_x: 7500,
    panel_focus_y: 2500,
  });

  // E não desfaz a escolha de quem está com outra gravura.
  expect((await escolher(a, await ler(a), "gravura_2")).result).toBe("applied");
  expect((await enquadrar(a, await ler(a), PAISAGEM)).result).toBe("applied");
  expect(await ler(a)).toMatchObject({ choice: "gravura_2" });
});

it("apagar a foto é ação separada e remove os arquivos dela", async () => {
  const a = await ambiente.pessoa();
  const arquivos = envios();
  const trocada = await arquivos.enviar(a);
  const id = await arquivos.enviar(a);
  const foto = { image_id: id, focus_x: 1000, focus_y: 9000 };
  expect((await enquadrar(a, await ler(a), foto)).result).toBe("applied");
  expect((await escolher(a, await ler(a), "gravura_2")).result).toBe("applied");
  const antes = await ler(a);
  expect((await apagar(a, antes)).result).toBe("applied");
  expect(await ler(a)).toMatchObject({ cover: PAISAGEM, choice: "gravura_2", photo: null });
  expect(await arquivos.baixar(a, id)).toBe(404);
  expect(await arquivos.baixar(a, trocada)).toBe(404);
  // O mesmo pedido, chegando por outro aparelho, já está cumprido.
  expect((await apagar(a, antes)).result).toBe("applied");
  expect((await escolher(a, await ler(a), "foto_propria")).code).toBe("capa_indisponivel");

  // Com a foto em uso, apagar volta para a gravura 1.
  const nova = await arquivos.enviar(a);
  expect((await enquadrar(a, await ler(a), { ...foto, image_id: nova })).result).toBe("applied");
  expect((await apagar(a, await ler(a))).result).toBe("applied");
  expect(await ler(a)).toMatchObject({ cover: PAISAGEM, choice: "gravura_1", photo: null });
  expect(await guardada(a)).toEqual({
    panel_cover_choice: null,
    panel_cover_id: null,
    panel_focus_x: 5000,
    panel_focus_y: 5000,
  });
});

it("dois aparelhos: o pedido atrasado vira conflito e não leva a foto nova", async () => {
  const a = await ambiente.pessoa();
  const arquivos = envios();
  const primeira = { image_id: await arquivos.enviar(a), focus_x: 5000, focus_y: 5000 };
  expect((await enquadrar(a, await ler(a), primeira)).result).toBe("applied");
  const noOutroAparelho = await ler(a);

  expect((await escolher(a, noOutroAparelho, "gravura_2")).result).toBe("applied");
  const atrasada = await escolher(a, noOutroAparelho, "sem_imagem");
  expect(atrasada.result).toBe("conflict");
  expect(atrasada.conflicts).toEqual([{ field: "choice", current: "gravura_2" }]);
  expect(await ler(a)).toMatchObject({ choice: "gravura_2" });

  const segunda = await arquivos.enviar(a);
  const trocar = await enquadrar(a, await ler(a), { ...primeira, image_id: segunda });
  expect(trocar.result).toBe("applied");
  expect(await arquivos.baixar(a, primeira.image_id)).toBe(404);
  const velho = await apagar(a, noOutroAparelho);
  expect(velho.result).toBe("conflict");
  expect(velho.conflicts).toEqual([{ field: "photo_id" }]);
  expect(await ler(a)).toMatchObject({ choice: "foto_propria", photo: { image_id: segunda } });
  expect(await arquivos.baixar(a, segunda)).toBe(200);
});

/** O que sobrou no banco das imagens do topo desta conta. */
const doTopo = async (pessoa: Pessoa) =>
  (
    await ambiente.comoAdmin<{ id: string }>(
      "SELECT id FROM stored_objects WHERE owner_id = $1 AND purpose = 'capa_painel' ORDER BY id",
      [pessoa.titular],
    )
  ).map(({ id }) => id);

it("troca: a foto anterior do topo é apagada, em uso ou guardada", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const arquivos = envios();
  const deB = await arquivos.enviar(b);
  const primeira = { image_id: await arquivos.enviar(a), focus_x: 2000, focus_y: 5000 };
  expect((await enquadrar(a, await ler(a), primeira)).result).toBe("applied");

  // Reenquadrar e trocar por gravura ou sem imagem não apagam nada.
  const reenquadrada = { ...primeira, focus_x: 8000 };
  expect((await enquadrar(a, await ler(a), reenquadrada)).result).toBe("applied");
  for (const choice of ["gravura_2", "sem_imagem"])
    expect((await escolher(a, await ler(a), choice)).result).toBe("applied");
  expect((await enquadrar(a, await ler(a), PAISAGEM)).result).toBe("applied");
  expect(await arquivos.baixar(a, primeira.image_id)).toBe(200);

  // Com a foto só guardada, enviar outra apaga a que estava guardada.
  const segunda = { ...primeira, image_id: await arquivos.enviar(a) };
  expect(await arquivos.baixar(a, primeira.image_id)).toBe(200);
  expect((await enquadrar(a, await ler(a), segunda)).result).toBe("applied");
  expect(await arquivos.baixar(a, primeira.image_id)).toBe(404);
  expect(await arquivos.baixar(a, segunda.image_id)).toBe(200);
  expect(await doTopo(a)).toEqual([segunda.image_id]);

  // Com a foto em uso, também.
  const terceira = { ...primeira, image_id: await arquivos.enviar(a) };
  expect((await enquadrar(a, await ler(a), terceira)).result).toBe("applied");
  expect(await doTopo(a)).toEqual([terceira.image_id]);
  expect((await escolher(a, await ler(a), "gravura_1")).result).toBe("applied");
  expect((await escolher(a, await ler(a), "foto_propria")).result).toBe("applied");
  expect(await ler(a)).toMatchObject({ cover: terceira, photo: terceira });
  expect(await doTopo(b)).toEqual([deB]);
});

it("falha no meio: se apagar a anterior falhar, a foto em uso continua", async () => {
  const a = await ambiente.pessoa();
  const arquivos = envios();
  const primeira = { image_id: await arquivos.enviar(a), focus_x: 5000, focus_y: 5000 };
  expect((await enquadrar(a, await ler(a), primeira)).result).toBe("applied");
  const antes = await ler(a);
  const segunda = { ...primeira, image_id: await arquivos.enviar(a) };
  const troca = a.envelope("alterarCapaDoPainel", {
    entity_id: a.titular,
    observed_version: antes.version,
    changes: { cover: { seen: antes.cover, next: segunda } },
  });
  await ambiente.comoAdmin(`
    CREATE FUNCTION falhar_apagar_capa_sintetica() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'falha sintética'; END $$;
    CREATE TRIGGER falhar_apagar_capa_sintetica AFTER DELETE ON stored_objects
    FOR EACH ROW EXECUTE FUNCTION falhar_apagar_capa_sintetica();
  `);
  try {
    expect((await a.enviar(troca)).status).toBeGreaterThanOrEqual(500);
    expect(await ler(a)).toEqual(antes);
    expect(await arquivos.baixar(a, primeira.image_id)).toBe(200);
    expect(await arquivos.baixar(a, segunda.image_id)).toBe(200);
  } finally {
    await ambiente.comoAdmin(
      "DROP TRIGGER falhar_apagar_capa_sintetica ON stored_objects; DROP FUNCTION falhar_apagar_capa_sintetica()",
    );
  }
  // O mesmo pedido, repetido: vale uma vez só e a nova continua lá.
  expect((await a.enviar(troca)).corpo.receipt.result).toBe("applied");
  expect((await a.enviar(troca)).corpo.receipt.result).toBe("applied");
  expect(await arquivos.baixar(a, primeira.image_id)).toBe(404);
  expect(await arquivos.baixar(a, segunda.image_id)).toBe(200);
});

/* O app do Mac guarda o pedido quando a internet cai e o manda depois. */
it("app do Mac: pedido guardado sem internet não apaga nem traz de volta foto trocada", async () => {
  const a = await ambiente.pessoa();
  const arquivos = envios();
  const primeira = { image_id: await arquivos.enviar(a), focus_x: 5000, focus_y: 5000 };
  expect((await enquadrar(a, await ler(a), primeira)).result).toBe("applied");
  const noMac = await ler(a);
  const guardado = (nome: string, changes: object) =>
    a.envelope(nome, { entity_id: a.titular, observed_version: noMac.version, changes });
  const apagarNaFila = guardado("apagarFotoDaCapa", {
    photo_id: { seen: primeira.image_id, next: null },
  });
  const enquadrarNaFila = guardado("alterarCapaDoPainel", {
    cover: { seen: noMac.cover, next: { ...primeira, focus_x: 100 } },
  });
  const escolherNaFila = guardado("escolherCapaDoPainel", {
    choice: { seen: "foto_propria", next: "gravura_2" },
  });

  const segunda = { ...primeira, image_id: await arquivos.enviar(a) };
  expect((await enquadrar(a, await ler(a), segunda)).result).toBe("applied");

  expect((await a.enviar(apagarNaFila)).corpo.receipt.result).toBe("conflict");
  expect((await a.enviar(enquadrarNaFila)).corpo.receipt.result).toBe("conflict");
  expect(await ler(a)).toMatchObject({ cover: segunda, photo: segunda });
  expect(await arquivos.baixar(a, segunda.image_id)).toBe(200);
  // A escolha da gravura não fala de foto: entra e a nova fica guardada.
  expect((await a.enviar(escolherNaFila)).corpo.receipt.result).toBe("applied");
  expect(await ler(a)).toMatchObject({ choice: "gravura_2", photo: segunda });
  expect(await doTopo(a)).toEqual([segunda.image_id]);
});

it("uma conta não muda, não apaga e não vê a imagem da outra", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const arquivos = envios();
  const id = await arquivos.enviar(a);
  const foto = { image_id: id, focus_x: 7500, focus_y: 5000 };
  expect((await enquadrar(b, await ler(b), foto)).code).toBe("capa_indisponivel");
  expect((await enquadrar(a, await ler(a), foto)).result).toBe("applied");

  const deA = await ler(a);
  for (const [nome, changes] of [
    ["escolherCapaDoPainel", { choice: { seen: "foto_propria", next: "sem_imagem" } }],
    ["apagarFotoDaCapa", { photo_id: { seen: id, next: null } }],
  ] as const) {
    const resposta = await b.comando(nome, {
      entity_id: a.titular,
      observed_version: deA.version,
      changes,
    });
    expect(resposta.corpo.receipt.code).toBe("nao_encontrado");
  }
  expect(await ler(a)).toEqual(deA);
  expect(await arquivos.baixar(b, id)).toBe(404);

  expect(await ler(b)).toMatchObject({ choice: "gravura_1", photo: null });
  const naCopiaDeB = await ambiente.banco.comoPessoa(b.titular, (banco) =>
    sql<{ id: string; fields: object }>`SELECT id, fields FROM sync_panel_cover`.execute(banco),
  );
  expect(naCopiaDeB.rows).toEqual([
    { id: b.titular, fields: { choice: null, photo_id: null, focus_x: 5000, focus_y: 5000 } },
  ]);
});

it("leva a imagem do topo para a cópia do aparelho", async () => {
  expect(COM_ARQUIVOS.copia).toContainEqual({
    tipo: "capaDoPainel",
    consulta: "capaDoPainel",
    vista: "sync_panel_cover",
  });
  const a = await ambiente.pessoa();
  expect((await escolher(a, await ler(a), "sem_imagem")).result).toBe("applied");
  const mudancas = await ambiente.comoAdmin(
    "SELECT entity_type, entity_id FROM change_log WHERE owner_id = $1",
    [a.titular],
  );
  expect(mudancas).toEqual([{ entity_type: "capaDoPainel", entity_id: a.titular }]);
});

it("com os arquivos desligados, a foto própria fica fora da escolha", async () => {
  const desligado = await abrirAmbiente({ conta: contaNoServidor, modulos: [contaNoServidor] });
  try {
    const a = await desligado.pessoa();
    const lida = await ler(a);
    expect(lida).toMatchObject({ choice: "gravura_1", photo: null, photo_available: false });
    expect((await escolher(a, lida, "foto_propria")).code).toBe("capa_indisponivel");
    expect((await escolher(a, lida, "gravura_2")).result).toBe("applied");
    expect(await ler(a)).toMatchObject({ choice: "gravura_2", photo_available: false });
  } finally {
    await desligado.fechar();
  }
});
