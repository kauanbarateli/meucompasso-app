/**
 * O aplicativo do Mac mostra o que o navegador mostra. Tela, seção, bloco ou propriedade que
 * exista só de um lado cai aqui, e só passa escrita nas exceções abaixo, com o motivo.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseSync } from "vite";
import { describe, expect, it } from "vitest";
import { DESTINOS_NA_TELA } from "../../web/telas/destinos-na-tela.ts";
import * as web from "../../web/telas/painel.ts";
import { DESTINOS_DA_CAPTURA } from "../pacote/destinos-da-captura.ts";
import * as mac from "../pacote/painel.tsx";

/** O item do registro, com cada função reduzida à presença dela. */
const ficha = (item: unknown) =>
  JSON.parse(
    JSON.stringify(item, (_chave, valor) => (typeof valor === "function" ? "função" : valor)),
  ) as unknown;
const fichas = (itens: readonly unknown[]) => itens.map(ficha);

describe("os registros das duas cascas", () => {
  it("têm as mesmas telas, na mesma ordem, e o assistente nas mesmas", () => {
    expect(fichas(mac.TELAS)).toEqual(fichas(web.TELAS));
    expect(ficha(mac.CAPTURAS)).toEqual(ficha(web.CAPTURAS));
    // MC25-01: cada tela declara se aceita o assistente. Estudos não aceita nas duas.
    expect(
      [...mac.TELAS, mac.CAPTURAS].filter((tela) => !tela.aceitaAssistente).map((tela) => tela.id),
    ).toEqual(["estudos"]);
  });

  it("têm os mesmos blocos, ações, destinos, avisos e comandos", () => {
    expect(fichas(mac.BLOCOS)).toEqual(fichas(web.BLOCOS));
    expect(fichas(mac.ACOES_DAS_TAREFAS)).toEqual(fichas(web.ACOES_DAS_TAREFAS));
    expect(fichas(mac.ACOES_DA_BARRA_DE_TAREFAS)).toEqual(fichas(web.ACOES_DA_BARRA_DE_TAREFAS));
    expect(ficha(mac.COLUNA_DAS_TAREFAS)).toEqual(ficha(web.COLUNA_DAS_TAREFAS));
    expect(fichas(DESTINOS_DA_CAPTURA)).toEqual(fichas(DESTINOS_NA_TELA));
    expect(mac.ITENS_COM_AVISO).toEqual(web.ITENS_COM_AVISO);
    expect(mac.COMANDOS_DECLARADOS).toEqual(web.COMANDOS_DECLARADOS);
  });

  it("têm as mesmas seções de Ajustes, fora as exceções", () => {
    const ids = (secoes: typeof web.SECOES) => secoes.map(({ id }) => id);
    const soNaWeb = ids(web.SECOES).filter((id) => !ids(mac.SECOES).includes(id));
    const soNoMac = ids(mac.SECOES).filter((id) => !ids(web.SECOES).includes(id));
    expect(soNaWeb).toEqual([]);
    expect(soNoMac).toEqual([
      "alertas", // ADR 0096: alertas deste Mac.
      "widget-mac", // O widget é do macOS.
      "captura-mac", // ADR 0104: barra de menus e captura deste Mac.
    ]);
    const diferentes: Record<string, object> = {
      // No Mac a seção não chama o serviço: só diz onde conectar.
      conexoes: { precisaDeInternet: false },
      // No Mac ela só explica a cópia local e o caminho pelo navegador.
      "baixar-dados": { precisaDeInternet: false },
      // Pede a senha da conta, que o app não recebe (ADR 0029): no Mac é só onde excluir.
      "excluir-conta": { precisaDeInternet: false },
    };
    expect(fichas(mac.SECOES.filter(({ id }) => !soNoMac.includes(id)))).toEqual(
      web.SECOES.filter(({ id }) => !soNaWeb.includes(id)).map((secao) =>
        ficha({ ...secao, ...diferentes[secao.id] }),
      ),
    );
  });
});

type No = Record<string, unknown> & { type?: string; name?: string };

const nome = (no: unknown): string => {
  const lido = no as (No & { object?: unknown; property?: unknown }) | undefined;
  return lido?.name ?? (lido?.object ? `${nome(lido.object)}.${nome(lido.property)}` : "?");
};
/** Uma lista de nomes, como os extras de uma tela, entra inteira na propriedade. */
const lista = (no: unknown) => {
  const itens = (no as { elements?: No[] } | undefined)?.elements;
  return itens?.every((item) => item.type === "Identifier") ? `=[${itens.map(nome)}]` : "";
};

/** Cada componente desenhado, com as propriedades e as áreas que o desligam. */
function usos(caminho: string) {
  const arquivo = fileURLToPath(new URL(caminho, import.meta.url));
  const { program, errors } = parseSync(arquivo, readFileSync(arquivo, "utf8"));
  expect(errors).toEqual([]);
  const achados: string[] = [];
  const andar = (lido: unknown, areas: string[]) => {
    if (Array.isArray(lido)) {
      for (const filho of lido) andar(filho, areas);
      return;
    }
    const no = lido as
      | (No & {
          callee?: No;
          arguments?: (No & { properties?: (No & { key?: No; value?: No })[] })[];
          openingElement?: { name: No; attributes: (No & { name?: No; value?: No })[] };
        })
      | null;
    if (!no || typeof no.type !== "string") return;
    let componente = "";
    let props: [string, unknown][] = [];
    if (no.type === "CallExpression" && no.callee?.name === "createElement") {
      const [tipo, objeto] = no.arguments ?? [];
      componente = nome(tipo);
      props = (objeto?.properties ?? []).map((p) =>
        p.type === "SpreadElement" ? ["...", undefined] : [nome(p.key), p.value],
      );
    } else if (no.type === "JSXElement" && no.openingElement) {
      componente = nome(no.openingElement.name);
      props = no.openingElement.attributes.map((a) =>
        a.type === "JSXSpreadAttribute"
          ? ["...", undefined]
          : [nome(a.name), (a.value as { expression?: No } | undefined)?.expression ?? a.value],
      );
    }
    const modulo = props.find(([chave]) => chave === "modulo")?.[1] as
      | { value?: string }
      | undefined;
    const area = componente === "SeAtiva" ? (modulo?.value ?? "?") : undefined;
    if (/^[A-Z]/.test(componente) && componente !== "SeAtiva" && componente !== "Fragment") {
      const escritas = props.map(([chave, valor]) => chave + lista(valor)).sort();
      achados.push(`${areas.map((a) => `${a}>`).join("")}${componente}(${escritas})`);
    }
    const dentro = area ? [...areas, area] : areas;
    for (const filho of Object.values(no))
      if (filho && typeof filho === "object") andar(filho, dentro);
  };
  andar(program, []);
  return achados;
}
const juntar = (...caminhos: string[]) => [...new Set(caminhos.flatMap(usos))].sort();
const so = (um: string[], outro: string[]) => um.filter((uso) => !outro.includes(uso));

describe("o que cada casca passa às telas", () => {
  it("é igual no registro, fora as exceções", () => {
    const daWeb = juntar("../../web/telas/painel.ts");
    const doMac = juntar("../pacote/painel.tsx");
    expect(so(daWeb, doMac)).toEqual([
      "AvisoDeEmailPendente()",
      // O app leva as telas no pacote e não tem as páginas de contato e situação do serviço.
      "SecaoDeSuporte(contato,situacao)",
    ]);
    expect(so(doMac, daWeb)).toEqual([
      // A confirmação do e-mail e a troca do perfil que pede sessão são do navegador.
      "AvisoDeEmailNoMac()",
      "AvisoDeEmailPendente(somenteNavegador)",
      // Os três de Conexões: no app não se conecta serviço, e a seção diz onde fazer.
      "Bloco(icone,titulo)",
      "Botao(aria-describedby,disabled,variante)",
      "MeuPerfil(Previa,somenteNavegador)",
    ]);
  });

  it("é igual na moldura e nos provedores, fora as exceções", () => {
    const moldura = juntar("../../web/telas/estrutura.tsx");
    const daWeb = juntar("../../web/telas/estrutura.tsx", "../../web/telas/casca-web.tsx");
    const doMac = juntar("../pacote/casca.tsx", "../pacote/capa.tsx");
    const componente = (uso: string) => uso.split("(")[0]?.split(">").at(-1) ?? "";
    // Peças de espera e de erro não são tela, seção nem propriedade.
    const soltas = ["FronteiraDoProvedor", "Suspense", "TelaEstado"];
    const daMoldura = new Set(moldura.map(componente).filter((c) => !soltas.includes(c)));
    const vale = (uso: string) =>
      daMoldura.has(componente(uso)) || componente(uso).startsWith("Provedor");
    const naWeb = daWeb.filter(vale);
    const noMac = doMac.filter(vale);
    expect(so(naWeb, noMac)).toEqual([
      // O pacote leva o arquivo da marca: no Mac é uma imagem.
      "Assinatura(endereco,nome)",
      // Sem estado sem internet no navegador: o Mac passa `semInternet` (MC25-01).
      "AssistenteFlutuante(janelaDaOrigem,projetoDaTarefa)",
      // No Mac o mesmo aviso sai de `CofreNoMac`, quando o serviço é o deste Mac.
      "AvisoDoCofreDeTeste()",
      // O menu do Mac e a procura na cópia local entram na busca do app (ADR 0104).
      "Busca(comandos,icones)",
      // O primeiro acesso é feito no navegador, onde a conta é criada.
      "Estrutura(Rodape,blocosDosAjustes,busca,marca,navegacao,nome,primeiroAcesso,secoes,telas)",
      // ADR 0067: o rascunho protegido é do navegador.
      "ProvedorDeRascunhos(porta)",
      "ProvedorDeTarefas(acoesDaBarra,acoesExtras,colunaExtra,retomar)",
      // O navegador já recebe o estado inicial da página.
      "ProvedorDoCliente(...,iniciais)",
    ]);
    expect(so(noMac, naWeb)).toEqual([
      "AssistenteFlutuante(janelaDaOrigem,projetoDaTarefa,semInternet)",
      // O app recusa janela aberta por código fora do gesto da pessoa.
      "Busca(...,comandos,icones,publicarNoMenu,soAbreNoGesto)",
      "Estrutura(Rodape,blocosDosAjustes,busca,marca,navegacao,nome,secoes,telas)",
      // Agenda e Hábitos sem internet (ADR 0079) e a hora da cópia no Painel (ADR 0037).
      "ProvedorDaAgendaNoMac(autorizarNoNavegador,escrita,semInternet)",
      "ProvedorDaReferenciaDoPainel(value)",
      "ProvedorDeHabitosNoMac(escrita,semInternet)",
      // ADR 0049: a fila de tarefas do Mac.
      "ProvedorDeTarefas(acoesDaBarra,acoesExtras,colunaExtra,escrita,motivoIndisponivel,retomar,somenteLeitura)",
      "ProvedorDoCliente(...,aceitesConfirmados,dados,semInternet)",
    ]);
  });
});
