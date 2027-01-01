/** As páginas públicas, como o servidor as entrega: sem conta, sem banco e sem JavaScript. */
import { lerProduto } from "@app/base/produto";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import Contato from "../app/contato/page.tsx";
import PrivacidadeAntiga from "../app/privacidade/[versao]/page.tsx";
import Privacidade from "../app/privacidade/page.tsx";
import TermosAntigos from "../app/termos/[versao]/page.tsx";
import Termos from "../app/termos/page.tsx";
import { versaoAtual } from "../legal/textos.ts";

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
  // A verdade de hoje: nenhuma cópia própria, e nenhuma promessa de recuperação.
  expect(tela).toContain("Ainda não fazemos cópia de segurança do serviço");
  expect(tela).toContain("6 horas no plano gratuito");
  expect(tela).not.toContain("cópias cifradas");
  expect(tela).not.toContain("Ainda será definido");
  expect(tela).not.toContain("Fornecedor das cópias de segurança");
  expect(tela).not.toContain("País do processamento das cópias de segurança");
  expect(tela).not.toContain("será informado antes da publicação");
});

it("a versão 2 permanece acessível, sem o texto novo nem o aviso de rascunho", async () => {
  const tela = await html(PrivacidadeAntiga({ params: Promise.resolve({ versao: "2" }) }));
  expect(tela).toContain("Versão 2, de 29 de dezembro de 2026");
  expect(tela).toContain("não recebe arquivos");
  expect(tela).not.toContain("Rascunho à espera de revisão jurídica");
  expect(tela).not.toContain("Virgínia do Norte");
});
it.each([
  ["privacidade", Privacidade, PrivacidadeAntiga, 3, 31],
  ["termos", Termos, TermosAntigos, 1, 28],
])(
  "%s: mostra número, data e situação e cada versão tem endereço próprio",
  async (nome, Atual, Antiga, numero, dia) => {
    semConfiguracao();
    const tela = await html(Atual());
    expect(tela.includes("Rascunho à espera de revisão jurídica")).toBe(
      nome === "privacidade" && versaoAtual("privacidade").rascunho,
    );
    expect(tela).toContain(`Versão ${numero}, de ${dia} de dezembro de 2026`);
    expect(tela).toContain(`href="/${nome}/${numero}"`);
    expect(tela).toContain(lerProduto().nome);
    expect(tela).not.toContain("{produto}");

    // A versão 1, aprovada, continua no endereço dela e não se diz rascunho.
    const primeira = await html(Antiga({ params: Promise.resolve({ versao: "1" }) }));
    expect(primeira).toContain("Versão 1, de 28 de dezembro de 2026");
    expect(primeira).not.toContain("Rascunho à espera de revisão jurídica");
    for (const versao of [String(numero + 1), "0", "01", "abc"]) {
      await expect(Antiga({ params: Promise.resolve({ versao }) })).rejects.toMatchObject({
        digest: expect.stringContaining("404"),
      });
    }
  },
);
