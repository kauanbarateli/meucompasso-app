/**
 * Os textos de privacidade e de termos: versão publicada não muda, e a versão de agora fala de
 * tudo o que o inventário e a lista de fornecedores declaram.
 */

import { createHash } from "node:crypto";
import { lerProduto } from "@app/base/produto";
import { PRAZOS_CUMPRIDOS } from "@app/servidor/inventario";
import { describe, expect, it } from "vitest";
import { dadoDoInventario, fraseDoFornecedor, TEXTOS, versaoAtual } from "../legal/textos.ts";
import { FORNECEDORES } from "../servidor/fornecedores.ts";
import { INVENTARIO } from "../servidor/inventario.ts";

/**
 * O resumo de cada versão que deixou de ser rascunho. Rascunho se reescreve à vontade. Linha que já está em `main` ou `construcao` não se
 * reescreve: texto novo é versão nova, com uma linha nova aqui.
 */
const PUBLICADAS: Record<string, string> = {
  "privacidade/1": "1624123164c1a6745d2874d6f801db5c0b0f382b8826348d034394b3693903e6",
  "privacidade/2": "e79d1b6ca353a8448bb24e4319c22e51e77fa82b1b3224f47444880d90537327",
  "privacidade/3": "7c49b8ae219639c4061e8cab79e31fdb538e2de41ab69b3dbf1c5342d156b437",
  "termos/1": "cdff6f512a42c1fe4de9f9b45aa7f85df68ba7b71e2733ecd7b7d41437ecaed2",
};

const resumo = (versao: unknown) =>
  createHash("sha256").update(JSON.stringify(versao)).digest("hex");

/** O resumo congela quando o texto deixa de ser rascunho. */
const congeladas = (textos: typeof TEXTOS) =>
  Object.fromEntries(
    Object.values(textos).flatMap((versoes) =>
      versoes
        .filter((versao) => !versao.rascunho)
        .map((versao) => [`${versao.documento}/${versao.numero}`, resumo(versao)]),
    ),
  );

it("nenhuma versão publicada foi editada, sumiu ou entrou sem registro", () => {
  expect(congeladas(TEXTOS)).toEqual(PUBLICADAS);
});

it("o rascunho não é cobrado, e a versão revisada é", () => {
  const revisada = { ...versaoAtual("termos"), rascunho: false };
  const rascunho = { ...versaoAtual("privacidade"), rascunho: true };
  const textos = { privacidade: [rascunho], termos: [revisada] };
  expect(congeladas(textos)).toEqual({ "termos/1": resumo(revisada) });
});

it.each(Object.entries(TEXTOS))("%s tem versões numeradas em ordem, com data", (_, versoes) => {
  expect(versoes.map((versao) => versao.numero)).toEqual(versoes.map((_v, i) => i + 1));
  for (const versao of versoes) expect(versao.data).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});

describe("a política de agora", () => {
  const { secoes } = versaoAtual("privacidade");
  const itens = secoes.flatMap((secao) => secao.itens ?? []);
  const completa = secoes.at(-1);
  const corpo = secoes.slice(0, -1).flatMap((secao) => secao.dados ?? []);
  // Uma só tabela para obras e cronômetro, dois prazos. A lista deve conter ambos.
  const doInventario = INVENTARIO.flatMap((d) => {
    if (!("guarda" in d)) return [];
    const principal = dadoDoInventario(d);
    if (d.tabela !== "public.works") return [principal];
    if (!("leituraEmAndamento" in d) || d.colunas.reading_session !== "texto")
      throw new Error("Faltou a leitura em andamento no inventário da Biblioteca.");
    return [principal, d.leituraEmAndamento];
  });

  it("termina na lista completa, com cada dado do inventário: o que é, para quê e até quando", () => {
    expect(completa?.titulo).toBe("Lista completa");
    for (const dado of doInventario) expect(completa?.dados).toContainEqual(dado);
  });

  it("inclui na lista completa os totais por referência exatamente como no inventário", () => {
    const entrada = INVENTARIO.find(
      (item) => item.tabela === "operation_diagnostics.account_usage",
    );
    if (!entrada || !("guarda" in entrada)) throw new Error("Inventário de consumo ausente.");
    expect(completa?.dados).toContainEqual(dadoDoInventario(entrada));
  });

  it("não sobra entrada: a lista completa é o inventário, sem repetir", () => {
    expect(completa?.dados).toHaveLength(doInventario.length);
  });

  it("resume no corpo: menos entradas que a lista, e no máximo três sobre aplicativo ligado", () => {
    expect(corpo.length).toBeLessThan(doInventario.length);
    const ligados = secoes.find((secao) => secao.titulo.includes("outro aplicativo"));
    expect(ligados?.dados?.length).toBeLessThanOrEqual(3);
  });

  it("promete o prazo que a limpeza cumpre, e não o que ela usa de corte", () => {
    // Corte de 90 dias, um de folga, a passagem diária e a janela em que ela pode começar.
    expect(PRAZOS_CUMPRIDOS).toEqual({
      diagnostico: 33,
      recibos: 93,
      diario: 93,
      concluidos: 33,
      comFalha: 93,
      vencidos: 3,
      propostas: 33,
      historico: 93,
    });
    // As cópias de segurança têm retenção própria, conferida na página de privacidade.
    const texto = JSON.stringify(secoes.filter((secao) => secao.titulo !== "Cópias de segurança"));
    for (const dias of Object.values(PRAZOS_CUMPRIDOS)) expect(texto).toContain(`${dias} dias`);
    // Sessão e janela de desfazer a exclusão do projeto não são prazos da limpeza.
    const prazosDeLimpeza = texto
      .replaceAll("30 dias sem uso", "")
      .replaceAll("depois dos 30 dias em que dá para desfazer", "")
      // A foto do livro tem um prazo separado do prazo do registro da obra.
      .replaceAll("a foto de capa de um livro excluído, depois de 30 dias", "")
      .replaceAll("a foto de capa de um livro excluído, na limpeza diária depois de 30 dias", "");
    expect(prazosDeLimpeza).not.toMatch(/(?<!\d)(30|90|91|31|92|32) dias/);
    expect(texto).not.toMatch(/um dia ou mais/i);
  });

  it("informa o prazo cumprido para a sessão e a chave de rascunhos vencidas", () => {
    for (const tabela of ["identity.session", "public.draft_keys"]) {
      const entrada = INVENTARIO.find((item) => item.tabela === tabela);
      expect(entrada && "prazo" in entrada && entrada.prazo).toContain(
        `até ${PRAZOS_CUMPRIDOS.vencidos} dias`,
      );
    }
  });

  it("diz o que guarda das ações em outros serviços, pela chave da pessoa e só confirmadas", () => {
    const sobre = secoes.find((secao) => secao.titulo === "Ações em outros serviços");
    const texto = JSON.stringify(sobre);

    expect(texto).toContain("usando a chave pessoal que você colou");
    expect(texto).toContain("só é enviada quando você a confirma");
    expect(texto).toContain(`${PRAZOS_CUMPRIDOS.propostas} dias`);
    expect(texto).toContain(`${PRAZOS_CUMPRIDOS.historico} dias`);
    // O que fica sem prazo é dito como é.
    expect(texto).toContain("até você resolver");
  });

  it("nomeia todo fornecedor, com papel, país e o que recebe, e nada além deles", () => {
    expect(itens).toEqual(FORNECEDORES.map(fraseDoFornecedor));
  });

  it("informa o uso e os dados da escrita de eventos no Google", () => {
    const google = FORNECEDORES.find((fornecedor) => fornecedor.id === "google");
    if (!google) throw new Error("Faltou o fornecedor Google.");
    expect(google.papel).toContain("criar, alterar ou excluir eventos quando você pedir");
    expect(google.dados).toContain("dados que você confirmar");
    for (const campo of ["título", "horário", "local", "descrição", "convidados"])
      expect(google.dados).toContain(campo);
    expect(google.dados).toContain("escolha sobre avisar os convidados");
  });
});

it("explica as áreas que já entram na cópia local e a escrita confirmada no ClickUp", () => {
  const secoes = versaoAtual("privacidade").secoes;
  const mac =
    secoes.find(({ titulo }) => titulo === "No aplicativo para Mac")?.paragrafos?.join(" ") ?? "";
  for (const trecho of ["projetos e vínculos", "cursos", "planos", "sessões de estudo"])
    expect(mac).toContain(trecho);
  const clickup = FORNECEDORES.find(({ id }) => id === "clickup");
  expect(clickup?.papel).toContain("quando você confirmar");
  for (const trecho of ["criar ou alterar tarefas", "comentários", "responsáveis"])
    expect(clickup?.dados).toContain(trecho);
  const acoes =
    secoes.find(({ titulo }) => titulo === "Ações em outros serviços")?.paragrafos?.join(" ") ?? "";
  // O que já fala com o serviço de verdade não é descrito como simulação.
  expect(acoes).toContain("usando a chave pessoal que você colou");
  expect(JSON.stringify(secoes)).not.toContain("simulador");
});

it("o nome do produto não está escrito no texto: vem de produto.json", () => {
  const { nome, nomeCurto } = lerProduto();
  const texto = JSON.stringify(TEXTOS).toLowerCase();
  expect(texto).toContain("{produto}");
  // A marca anterior também não pode ficar para trás em uma versão nova.
  expect(texto).not.toContain("compasso");
  for (const marca of [nome, nomeCurto]) expect(texto).not.toContain(marca.toLowerCase());
});
