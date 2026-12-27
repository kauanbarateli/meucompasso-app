import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { criarArmazenamentoEmMemoria } from "@app/conectores/armazenamento";
import { contaNoServidor } from "@app/conta/servidor";
import { criarApiDeArquivos } from "@app/servidor/arquivos";
import { abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";

let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: contaNoServidor, modulos: [contaNoServidor] });
});
afterAll(() => ambiente?.fechar());

it("só associa foto pronta do titular e mantém a anterior quando o envio falha", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const armazenamento = criarArmazenamentoEmMemoria({
    agora: () => new Date(ambiente.relogio.agora()),
  });
  const api = criarApiDeArquivos({ ...ambiente.fontes, armazenamento });
  const bytes = readFileSync(new URL("./fixtures/imagem-valida.png", import.meta.url));
  const enviar = (pessoa: Pessoa, caminho: string, corpo: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(corpo),
      }),
    );
  const reservar = async () => {
    const resposta = await enviar(a, "pedir", {
      operation_id: ambiente.novoId(),
      purpose: "foto_perfil",
      name: "sintetica.png",
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    expect(resposta.status).toBe(200);
    return (await resposta.json()).data;
  };
  const vincular = async (pessoa: Pessoa, foto: string, visto: string | null, versao: number) =>
    pessoa.comando("editarPerfil", {
      entity_id: pessoa.titular,
      observed_version: versao,
      changes: { photo_id: { seen: visto, next: foto } },
    });
  const primeira = await reservar();
  expect((await vincular(a, primeira.id, null, 1)).corpo.receipt.result).toBe("rejected");
  expect(
    (
      await armazenamento.atender(
        new Request(primeira.upload_url, {
          method: "PUT",
          headers: primeira.upload_headers,
          body: Uint8Array.from(bytes),
        }),
      )
    ).ok,
  ).toBe(true);
  expect(
    (
      await enviar(a, "finalizar", {
        operation_id: ambiente.novoId(),
        id: primeira.id,
        version_id: primeira.version_id,
      })
    ).status,
  ).toBe(200);
  expect((await vincular(b, primeira.id, null, 1)).corpo.receipt.result).toBe("rejected");
  expect((await vincular(a, primeira.id, null, 1)).corpo.receipt.result).toBe("applied");
  const nova = await reservar();
  expect((await vincular(a, nova.id, primeira.id, 2)).corpo.receipt.result).toBe("rejected");
  expect((await a.consulta("perfilDaConta")).corpo.data.photo_id).toBe(primeira.id);
  expect((await b.consulta("perfilDaConta")).corpo.data.photo_id).toBeNull();
});
