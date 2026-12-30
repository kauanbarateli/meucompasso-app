import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { criarArmazenamentoEmMemoria } from "@app/conectores/armazenamento";
import { contaNoServidor, excluirDoTitular } from "@app/conta/servidor";
import { criarApiDeArquivos } from "@app/servidor/arquivos";
import { abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";

let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: contaNoServidor, modulos: [contaNoServidor] });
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
    perfil: { panel_cover_id: imagens[0], panel_focus_x: 2500, panel_focus_y: 7500 },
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
