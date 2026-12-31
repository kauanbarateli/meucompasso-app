import { contaNoServidor, excluirDoTitular } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: contaNoServidor, modulos: [contaNoServidor] });
});
afterAll(() => ambiente?.fechar());

const editar = (pessoa: Pessoa, id: string, versao: number, changes: Record<string, unknown>) =>
  pessoa.comando("editarPerfil", { entity_id: id, observed_version: versao, changes });

it("uma conta altera nome e atalhos sem expor dados à outra, em recibo ou diagnóstico", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const anterior = (await a.consulta("perfilDaConta")).corpo.data;
  const links = [
    { type: "portfolio", url: "https://exemplo.invalid/portfolio" },
    { type: "linkedin", url: null },
    { type: "instagram", url: null },
  ];
  const resposta = await editar(a, anterior.id, anterior.version, {
    name: { seen: anterior.name, next: "Pessoa Alterada" },
    links: { seen: anterior.links, next: links },
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
  expect(JSON.stringify(resposta.corpo)).not.toContain("Pessoa Alterada");
  expect((await a.consulta("minhaConta")).corpo.data.nome).toBe("Pessoa Alterada");
  expect((await a.consulta("perfilDaConta")).corpo.data.links).toEqual(links);
  expect(JSON.stringify((await b.consulta("perfilDaConta")).corpo)).not.toContain(
    "exemplo.invalid/portfolio",
  );
  const tentativa = await editar(b, anterior.id, anterior.version, {
    name: { seen: "Pessoa Alterada", next: "Outra" },
  });
  expect(tentativa.corpo.receipt.result).toBe("rejected");
  expect(JSON.stringify(ambiente.diagnosticos)).not.toContain("Pessoa Alterada");
});

it("recusa link inseguro e foto que não pertence à conta", async () => {
  const a = await ambiente.pessoa();
  const perfil = (await a.consulta("perfilDaConta")).corpo.data;
  const links = [...perfil.links];
  links[0] = { type: "portfolio", url: "javascript:alert(1)" };
  expect(
    (await editar(a, perfil.id, perfil.version, { links: { seen: perfil.links, next: links } }))
      .corpo.receipt.result,
  ).toBe("rejected");
  expect(
    (
      await editar(a, perfil.id, perfil.version, {
        photo_id: { seen: null, next: ambiente.novoId() },
      })
    ).corpo.receipt.result,
  ).toBe("rejected");
  expect((await a.consulta("perfilDaConta")).corpo.data.photo_id).toBeNull();
});

it("exporta o perfil e remove somente perfil, atalhos e fotos do titular", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const objetos = [ambiente.novoId(), ambiente.novoId()];
  for (const [indice, pessoa] of [a, b].entries()) {
    const perfil = (await pessoa.consulta("perfilDaConta")).corpo.data;
    const links = [
      { type: "portfolio", url: `https://exemplo.invalid/${indice}` },
      ...perfil.links.slice(1),
    ];
    expect(
      (
        await editar(pessoa, perfil.id, perfil.version, {
          name: { seen: perfil.name, next: `Nome ${indice}` },
          links: { seen: perfil.links, next: links },
        })
      ).corpo.receipt.result,
    ).toBe("applied");
    await ambiente.banco.comoPessoa(pessoa.titular, async (banco) => {
      await sql`INSERT INTO stored_objects(owner_id, id, purpose, original_name, created_at)
        VALUES (${pessoa.titular}, ${objetos[indice]}, 'foto_perfil', 'sintetico.png', now())`.execute(
        banco,
      );
      await sql`UPDATE account_profiles SET photo_id = ${objetos[indice]} WHERE owner_id = ${pessoa.titular}`.execute(
        banco,
      );
    });
  }
  const exportado = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    contaNoServidor.dadosDaConta.exportar({ banco, titular: a.titular } as never),
  );
  expect(JSON.stringify(exportado)).toContain("Nome 0");
  expect(JSON.stringify(exportado)).toContain("https://exemplo.invalid/0");
  await ambiente.banco.comoPessoa(a.titular, (banco) =>
    excluirDoTitular({ banco, titular: a.titular }),
  );
  const restantes = await ambiente.comoAdmin<{ owner_id: string }>(
    "SELECT owner_id FROM account_profiles WHERE owner_id IN ($1, $2)",
    [a.titular, b.titular],
  );
  expect(restantes).toEqual([{ owner_id: b.titular }]);
  const arquivos = await ambiente.comoAdmin<{ id: string }>(
    "SELECT id FROM stored_objects WHERE id IN ($1, $2)",
    objetos,
  );
  expect(arquivos).toEqual([{ id: objetos[1] }]);
  expect((await b.consulta("perfilDaConta")).corpo.data.links[0].url).toBe(
    "https://exemplo.invalid/1",
  );
});

it("uma mudança de fuso atualiza o perfil sem perder o nome e os atalhos", async () => {
  const pessoa = await ambiente.pessoa({ fuso: "America/Sao_Paulo" });
  const perfil = (await pessoa.consulta("perfilDaConta")).corpo.data;
  expect(
    (
      await editar(pessoa, perfil.id, perfil.version, {
        name: { seen: perfil.name, next: "Nome preservado" },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  const fuso = (await pessoa.consulta("fusoDaConta")).corpo.data;
  expect(
    (
      await pessoa.comando("trocarFuso", {
        entity_id: fuso.id,
        observed_version: fuso.version,
        changes: { timezone: { seen: fuso.fuso, next: "America/Manaus" } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  const atual = (await pessoa.consulta("perfilDaConta")).corpo.data;
  expect(atual).toMatchObject({
    name: "Nome preservado",
    fuso: "America/Manaus",
    links: perfil.links,
  });
  expect((await pessoa.consulta("minhaConta")).corpo.data).toMatchObject({
    nome: "Nome preservado",
    fuso: "America/Manaus",
  });
});
