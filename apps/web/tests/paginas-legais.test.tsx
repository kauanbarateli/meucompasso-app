/** As páginas públicas, como o servidor as entrega: sem conta, sem banco e sem JavaScript. */
import { lerProduto } from "@app/base/produto";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import Contato from "../app/contato/page.tsx";
import PrivacidadeAntiga from "../app/privacidade/[versao]/page.tsx";
import Privacidade from "../app/privacidade/page.tsx";
import TermosAntigos from "../app/termos/[versao]/page.tsx";
import Termos from "../app/termos/page.tsx";

afterEach(() => vi.unstubAllEnvs());

const html = async (pagina: unknown) => renderToStaticMarkup((await pagina) as never);
const semConfiguracao = () => {
  vi.stubEnv("RESPONSAVEL_PELOS_DADOS", "");
  vi.stubEnv("CONTATO_PARA_DADOS", "");
};
const comConfiguracao = () => {
  vi.stubEnv("RESPONSAVEL_PELOS_DADOS", "Organização de Teste");
  vi.stubEnv("CONTATO_PARA_DADOS", "dados@exemplo.test");
};

describe.each([
  ["privacidade", Privacidade],
  ["termos", Termos],
  ["contato", Contato],
])("/%s", (_, Pagina) => {
  it("sem configuração, diz que responsável e contato ainda serão definidos", async () => {
    semConfiguracao();
    const tela = await html(Pagina());
    expect(tela).toContain("ainda serão definidos");
    expect(tela).not.toContain("mailto:");
  });

  it("com configuração, mostra os dois", async () => {
    comConfiguracao();
    const tela = await html(Pagina());
    expect(tela).toContain("Organização de Teste");
    expect(tela).toContain('href="mailto:dados@exemplo.test"');
    expect(tela).not.toContain("ainda serão definidos");
  });

  it("não leva ao cadastro nem fala dele fechado", async () => {
    expect(await html(Pagina())).not.toContain("/criar-conta");
  });
});

it("descreve as cópias de segurança sem expor as pendências de publicação", async () => {
  const tela = await html(Privacidade());
  expect(tela).toContain("<h2>Cópias de segurança</h2>");
  expect(tela).toContain("cópias cifradas do banco de dados e dos arquivos em outro serviço");
  expect(tela).toContain(
    "uma cópia por dia durante sete dias e uma por semana até completar 30 dias",
  );
  expect(tela).toContain("podem ficar nessas cópias por até 30 dias");
  expect(tela).toContain("aplicamos a exclusão antes de liberar o acesso");
  expect(tela).not.toContain("Fornecedor das cópias de segurança");
  expect(tela).not.toContain("País do processamento das cópias de segurança");
  expect(tela).not.toContain("será informado antes da publicação");
});

it.each([
  ["privacidade", Privacidade, PrivacidadeAntiga],
  ["termos", Termos, TermosAntigos],
])(
  "%s: se diz rascunho, mostra número e data e tem endereço próprio",
  async (nome, Atual, Antiga) => {
    semConfiguracao();
    const tela = await html(Atual());
    expect(tela).toContain("Rascunho à espera de revisão jurídica");
    expect(tela).toContain("Versão 1, de 26 de dezembro de 2026");
    expect(tela).toContain(`href="/${nome}/1"`);
    expect(tela).toContain(lerProduto().nome);
    expect(tela).not.toContain("{produto}");

    expect(await html(Antiga({ params: Promise.resolve({ versao: "1" }) }))).toContain(
      "Versão 1, de 26 de dezembro de 2026",
    );
    for (const versao of ["2", "0", "01", "abc"]) {
      await expect(Antiga({ params: Promise.resolve({ versao }) })).rejects.toMatchObject({
        digest: expect.stringContaining("404"),
      });
    }
  },
);
