import { contaNoServidor } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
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

it("exporta o perfil e exclui só o da própria conta", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const perfil = (await a.consulta("perfilDaConta")).corpo.data;
  await editar(a, perfil.id, perfil.version, {
    name: { seen: perfil.name, next: "Nome Exportado" },
  });
  const exportado = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    contaNoServidor.dadosDaConta.exportar({ banco, titular: a.titular } as never),
  );
  expect(JSON.stringify(exportado)).toContain("Nome Exportado");
  await ambiente.banco.comoPessoa(a.titular, (banco) =>
    contaNoServidor.dadosDaConta.excluir({ banco, titular: a.titular } as never),
  );
  expect((await b.consulta("perfilDaConta")).corpo.data.id).toBe(b.titular);
  const linhas = await ambiente.comoAdmin<{ owner_id: string }>(
    "SELECT owner_id FROM account_profiles WHERE owner_id = $1",
    [a.titular],
  );
  expect(linhas).toHaveLength(0);
});
