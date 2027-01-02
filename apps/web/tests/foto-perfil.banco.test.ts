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

/** Envia fotos pela API de arquivos e diz o que cada conta ainda consegue baixar. */
function fotos() {
  const armazenamento = criarArmazenamentoEmMemoria({
    agora: () => new Date(ambiente.relogio.agora()),
  });
  const api = criarApiDeArquivos({ ...ambiente.fontes, armazenamento });
  const bytes = readFileSync(new URL("./fixtures/imagem-valida.png", import.meta.url));
  const pedir = async (pessoa: Pessoa, caminho: string, corpo: object) => {
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(corpo),
      }),
    );
    expect(resposta.status).toBe(200);
    return (await resposta.json()).data;
  };
  return {
    /** 200 enquanto o arquivo existe e é desta conta. */
    baixar: async (pessoa: Pessoa, id: string) =>
      (
        await api.tratar(
          new Request(`${ORIGEM}/api/v1/arquivos/${id}`, { headers: pessoa.cabecalhos }),
        )
      ).status,
    async enviar(pessoa: Pessoa): Promise<string> {
      const objeto = await pedir(pessoa, "pedir", {
        operation_id: ambiente.novoId(),
        purpose: "foto_perfil",
        name: "sintetica.png",
        size: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
      const posto = await armazenamento.atender(
        new Request(objeto.upload_url, {
          method: "PUT",
          headers: objeto.upload_headers,
          body: Uint8Array.from(bytes),
        }),
      );
      expect(posto.ok).toBe(true);
      await pedir(pessoa, "finalizar", {
        operation_id: ambiente.novoId(),
        id: objeto.id,
        version_id: objeto.version_id,
      });
      return objeto.id;
    },
  };
}

const perfilDe = async (pessoa: Pessoa) => (await pessoa.consulta("perfilDaConta")).corpo.data;
type Perfil = Awaited<ReturnType<typeof perfilDe>>;
/** O pedido inteiro, para poder repeti-lo como o aparelho repete quando a resposta se perde. */
const pedidoDeFoto = (pessoa: Pessoa, lido: Perfil, next: string | null) =>
  pessoa.envelope("editarPerfil", {
    entity_id: pessoa.titular,
    observed_version: lido.version,
    changes: { photo_id: { seen: lido.photo_id, next } },
  });
const porFoto = async (pessoa: Pessoa, lido: Perfil, next: string | null) =>
  (await pessoa.enviar(pedidoDeFoto(pessoa, lido, next))).corpo.receipt;

/** O que sobrou no banco das fotos de perfil desta conta. */
const guardadas = async (pessoa: Pessoa) =>
  (
    await ambiente.comoAdmin<{ id: string }>(
      "SELECT id FROM stored_objects WHERE owner_id = $1 AND purpose = 'foto_perfil' ORDER BY id",
      [pessoa.titular],
    )
  ).map(({ id }) => id);

it("troca: a foto anterior é apagada quando a nova passa a valer", async () => {
  const a = await ambiente.pessoa();
  const arquivos = fotos();
  const semUso = await arquivos.enviar(a);
  const primeira = await arquivos.enviar(a);
  expect((await porFoto(a, await perfilDe(a), primeira)).result).toBe("applied");
  // A que foi enviada e nunca aplicada sai junto: nenhuma tela chega mais a ela.
  expect(await guardadas(a)).toEqual([primeira]);
  expect(await arquivos.baixar(a, semUso)).toBe(404);

  const segunda = await arquivos.enviar(a);
  // Enviar ainda não troca: a que está em uso continua.
  expect(await arquivos.baixar(a, primeira)).toBe(200);
  expect((await porFoto(a, await perfilDe(a), segunda)).result).toBe("applied");
  expect(await perfilDe(a)).toMatchObject({ photo_id: segunda });
  expect(await arquivos.baixar(a, primeira)).toBe(404);
  expect(await arquivos.baixar(a, segunda)).toBe(200);
  expect(await guardadas(a)).toEqual([segunda]);

  // Mudar o nome não mexe em arquivo nenhum, nem no que acabou de chegar e espera ser aplicado.
  const esperando = await arquivos.enviar(a);
  const lido = await perfilDe(a);
  const nome = await a.comando("editarPerfil", {
    entity_id: a.titular,
    observed_version: lido.version,
    changes: { name: { seen: lido.name, next: "Pessoa de ensaio" } },
  });
  expect(nome.corpo.receipt.result).toBe("applied");
  expect(await guardadas(a)).toEqual([segunda, esperando].sort());
});

it("remoção: apaga a foto e não há como voltar a ela", async () => {
  const a = await ambiente.pessoa();
  const arquivos = fotos();
  const foto = await arquivos.enviar(a);
  expect((await porFoto(a, await perfilDe(a), foto)).result).toBe("applied");
  const antes = await perfilDe(a);
  expect((await porFoto(a, antes, null)).result).toBe("applied");
  expect(await perfilDe(a)).toMatchObject({ photo_id: null });
  expect(await arquivos.baixar(a, foto)).toBe(404);
  expect(await guardadas(a)).toEqual([]);
  expect((await porFoto(a, await perfilDe(a), foto)).code).toBe("foto_indisponivel");
  // As chaves do arquivo ficam marcadas para a limpeza do armazenamento.
  const chaves = await ambiente.comoAdmin(
    "SELECT 1 FROM storage_private.removal_queue WHERE owner_id = $1",
    [a.titular],
  );
  expect(chaves.length).toBeGreaterThan(0);
});

it("pedido repetido ou atrasado não apaga a foto que está em uso", async () => {
  const a = await ambiente.pessoa();
  const arquivos = fotos();
  const primeira = await arquivos.enviar(a);
  expect((await porFoto(a, await perfilDe(a), primeira)).result).toBe("applied");
  const noOutroAparelho = await perfilDe(a);

  const segunda = await arquivos.enviar(a);
  const troca = pedidoDeFoto(a, noOutroAparelho, segunda);
  expect((await a.enviar(troca)).corpo.receipt.result).toBe("applied");
  // A resposta se perdeu e o aparelho manda o mesmo pedido de novo.
  expect((await a.enviar(troca)).corpo.receipt.result).toBe("applied");
  expect(await arquivos.baixar(a, segunda)).toBe(200);

  // O outro aparelho ainda vê a primeira: remover ou trocar a partir dela vira conflito.
  expect((await porFoto(a, noOutroAparelho, null)).result).toBe("conflict");
  const terceira = await arquivos.enviar(a);
  expect((await porFoto(a, noOutroAparelho, terceira)).result).toBe("conflict");
  expect(await perfilDe(a)).toMatchObject({ photo_id: segunda });
  expect(await arquivos.baixar(a, segunda)).toBe(200);
});

it("falha no meio: se apagar a anterior falhar, nada muda", async () => {
  const a = await ambiente.pessoa();
  const arquivos = fotos();
  const primeira = await arquivos.enviar(a);
  expect((await porFoto(a, await perfilDe(a), primeira)).result).toBe("applied");
  const segunda = await arquivos.enviar(a);
  const antes = await perfilDe(a);
  const troca = pedidoDeFoto(a, antes, segunda);
  const remocao = pedidoDeFoto(a, antes, null);
  await ambiente.comoAdmin(`
    CREATE FUNCTION falhar_apagar_foto_sintetica() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'falha sintética'; END $$;
    CREATE TRIGGER falhar_apagar_foto_sintetica AFTER DELETE ON stored_objects
    FOR EACH ROW EXECUTE FUNCTION falhar_apagar_foto_sintetica();
  `);
  try {
    for (const pedido of [troca, remocao]) {
      expect((await a.enviar(pedido)).status).toBeGreaterThanOrEqual(500);
      expect(await perfilDe(a)).toEqual(antes);
      expect(await arquivos.baixar(a, primeira)).toBe(200);
      expect(await arquivos.baixar(a, segunda)).toBe(200);
    }
  } finally {
    await ambiente.comoAdmin(
      "DROP TRIGGER falhar_apagar_foto_sintetica ON stored_objects; DROP FUNCTION falhar_apagar_foto_sintetica()",
    );
  }
  expect((await a.enviar(troca)).corpo.receipt.result).toBe("applied");
  expect(await arquivos.baixar(a, primeira)).toBe(404);
});

it("conta de outra pessoa: trocar ou remover não toca a foto alheia", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const arquivos = fotos();
  const deA = await arquivos.enviar(a);
  expect((await porFoto(a, await perfilDe(a), deA)).result).toBe("applied");
  const primeiraDeB = await arquivos.enviar(b);
  expect((await porFoto(b, await perfilDe(b), primeiraDeB)).result).toBe("applied");
  const segundaDeB = await arquivos.enviar(b);
  expect((await porFoto(b, await perfilDe(b), segundaDeB)).result).toBe("applied");
  expect((await porFoto(b, await perfilDe(b), null)).result).toBe("applied");

  const perfil = await perfilDe(a);
  const alheio = await b.comando("editarPerfil", {
    entity_id: a.titular,
    observed_version: perfil.version,
    changes: { photo_id: { seen: deA, next: null } },
  });
  expect(alheio.corpo.receipt.code).toBe("nao_encontrado");
  expect(await perfilDe(a)).toEqual(perfil);
  expect(await arquivos.baixar(a, deA)).toBe(200);
  expect(await guardadas(a)).toEqual([deA]);
  expect(await guardadas(b)).toEqual([]);
});
