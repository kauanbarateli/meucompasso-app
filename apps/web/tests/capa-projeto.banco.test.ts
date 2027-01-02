import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fuso, instante } from "@app/base/tempo";
import { criarArmazenamentoEmMemoria } from "@app/conectores/armazenamento";
import { criarApiDeArquivos } from "@app/servidor/arquivos";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
});
afterAll(() => ambiente?.fechar());

const bytes = readFileSync(new URL("./fixtures/imagem-larga.png", import.meta.url));
const armazenamento = criarArmazenamentoEmMemoria({
  agora: () => new Date(ambiente.relogio.agora()),
});

async function projeto(pessoa: Pessoa) {
  const id = ambiente.novoId();
  const resultado = await pessoa.comando("criarProjeto", {
    entity_id: id,
    changes: { name: { next: "Projeto sintético" } },
  });
  expect(resultado.corpo.receipt.result).toBe("applied");
  return id;
}

async function reservar(pessoa: Pessoa) {
  const api = criarApiDeArquivos({ ...ambiente.fontes, armazenamento });
  const requisitar = (caminho: string, corpo: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(corpo),
      }),
    );
  const pedido = await requisitar("pedir", {
    operation_id: ambiente.novoId(),
    purpose: "capa_projeto",
    name: "capa.png",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  expect(pedido.status).toBe(200);
  const reserva = (await pedido.json()).data;
  const chegada = await armazenamento.atender(
    new Request(reserva.upload_url, {
      method: "PUT",
      headers: reserva.upload_headers,
      body: Uint8Array.from(bytes),
    }),
  );
  expect(chegada.ok).toBe(true);
  return {
    api,
    id: reserva.id as string,
    finalizar: () =>
      requisitar("finalizar", {
        operation_id: ambiente.novoId(),
        id: reserva.id,
        version_id: reserva.version_id,
      }),
  };
}
async function mudar(pessoa: Pessoa, projetoId: string, versao: number, changes: object) {
  return (
    await pessoa.comando("alterarCapaDoProjeto", {
      entity_id: projetoId,
      observed_version: versao,
      changes,
    })
  ).corpo.receipt;
}

describe("capa privada de projeto", () => {
  it("só publica imagem pronta da própria conta e protege o endereço da outra", async () => {
    const a = await ambiente.pessoa();
    const b = await ambiente.pessoa();
    const projetoA = await projeto(a);
    const projetoB = await projeto(b);
    const reserva = await reservar(a);
    expect(
      await mudar(b, projetoB, 1, { pending_cover_id: { seen: null, next: reserva.id } }),
    ).toMatchObject({ result: "rejected" });
    expect(
      await mudar(a, projetoA, 1, { pending_cover_id: { seen: null, next: reserva.id } }),
    ).toMatchObject({ result: "applied" });
    expect(
      await mudar(a, projetoA, 2, {
        cover_id: { seen: null, next: reserva.id },
        pending_cover_id: { seen: reserva.id, next: null },
      }),
    ).toMatchObject({ result: "rejected" });
    expect((await reserva.finalizar()).ok).toBe(true);
    expect(
      await mudar(a, projetoA, 2, {
        cover_id: { seen: null, next: reserva.id },
        pending_cover_id: { seen: reserva.id, next: null },
      }),
    ).toMatchObject({ result: "applied" });
    const detalhe = (await a.consulta("detalheDoProjeto", { id: projetoA })).corpo.data;
    expect(detalhe.projeto.capa_id).toBe(reserva.id);
    expect(
      (
        await reserva.api.tratar(
          new Request(`${ORIGEM}/api/v1/arquivos/${reserva.id}`, { headers: b.cabecalhos }),
        )
      ).status,
    ).toBe(404);
  });

  it("descarta o envio antigo ao escolher outro e só troca a capa depois da confirmação", async () => {
    const a = await ambiente.pessoa();
    const id = await projeto(a);
    const primeira = await reservar(a);
    expect(
      await mudar(a, id, 1, { pending_cover_id: { seen: null, next: primeira.id } }),
    ).toMatchObject({ result: "applied" });
    expect((await primeira.finalizar()).ok).toBe(true);
    expect(
      await mudar(a, id, 2, {
        cover_id: { seen: null, next: primeira.id },
        pending_cover_id: { seen: primeira.id, next: null },
      }),
    ).toMatchObject({ result: "applied" });
    const antiga = await reservar(a);
    const nova = await reservar(a);
    expect(
      await mudar(a, id, 3, { pending_cover_id: { seen: null, next: antiga.id } }),
    ).toMatchObject({ result: "applied" });
    expect(
      await mudar(a, id, 4, { pending_cover_id: { seen: antiga.id, next: nova.id } }),
    ).toMatchObject({ result: "applied" });
    expect((await antiga.finalizar()).ok).toBe(false);
    expect((await a.consulta("detalheDoProjeto", { id })).corpo.data.projeto.capa_id).toBe(
      primeira.id,
    );
    expect((await nova.finalizar()).ok).toBe(true);
    expect(
      await mudar(a, id, 5, {
        cover_id: { seen: primeira.id, next: nova.id },
        pending_cover_id: { seen: nova.id, next: null },
      }),
    ).toMatchObject({ result: "applied" });
    expect(
      (
        await primeira.api.tratar(
          new Request(`${ORIGEM}/api/v1/arquivos/${primeira.id}`, { headers: a.cabecalhos }),
        )
      ).status,
    ).toBe(404);
  });

  it("não finaliza uma capa pendente depois de excluir o projeto", async () => {
    const a = await ambiente.pessoa();
    const id = await projeto(a);
    const reserva = await reservar(a);
    expect(
      await mudar(a, id, 1, { pending_cover_id: { seen: null, next: reserva.id } }),
    ).toMatchObject({ result: "applied" });
    expect(
      (await a.comando("excluirProjeto", { entity_id: id, observed_version: 2 })).corpo.receipt
        .result,
    ).toBe("applied");
    expect((await reserva.finalizar()).ok).toBe(false);
    expect(
      (
        await reserva.api.tratar(
          new Request(`${ORIGEM}/api/v1/arquivos/${reserva.id}`, { headers: a.cabecalhos }),
        )
      ).status,
    ).toBe(404);
  });

  it("limpa envio privado abandonado", async () => {
    const a = await ambiente.pessoa();
    const id = await projeto(a);
    const reserva = await reservar(a);
    expect(
      await mudar(a, id, 1, { pending_cover_id: { seen: null, next: reserva.id } }),
    ).toMatchObject({ result: "applied" });
    await ambiente.comoAdmin(
      "UPDATE stored_objects SET created_at = $1 WHERE owner_id = $2 AND id = $3",
      ["2026-03-14T14:00:00Z", a.titular, reserva.id],
    );
    const modulos: readonly ModuloNoServidor[] = MODULOS;
    const excluidos = modulos.find((item) => item.id === "projetos")?.excluidos;
    if (!excluidos) throw new Error("Limpeza de projetos indisponível.");
    await ambiente.banco.comoPessoa(a.titular, async (banco) =>
      excluidos.apagarAnteriores(
        {
          banco,
          titular: a.titular,
          fuso: fuso("America/Sao_Paulo"),
          agora: ambiente.relogio.agora(),
        },
        instante("2026-02-14T14:00:00Z"),
      ),
    );
    const detalhe = (await a.consulta("detalheDoProjeto", { id })).corpo.data;
    expect(detalhe.projeto.capa_pendente_id).toBeNull();
    expect((await reserva.finalizar()).ok).toBe(false);
  });
});
