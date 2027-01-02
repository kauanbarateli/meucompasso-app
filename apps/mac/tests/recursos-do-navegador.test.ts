// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * O que o navegador faz sozinho e a janela do app só faz quando alguém implementa. Cada uso nas
 * telas do pacote está contado aqui, com o que o app faz dele. Uso novo quebra o teste: diga como
 * o app atende (ou tire o botão do app) antes de acrescentar a contagem.
 */
const RAIZ = fileURLToPath(new URL("../../../", import.meta.url));
const TELAS = ["modules", "packages/ui", "packages/cliente", "apps/mac/pacote"];

function codigo(pasta: string): string[] {
  return readdirSync(pasta, { withFileTypes: true }).flatMap((item) => {
    const caminho = join(pasta, item.name);
    if (item.isDirectory())
      return ["node_modules", "tests"].includes(item.name) ? [] : codigo(caminho);
    return /(?<!\.test)\.tsx?$/.test(item.name) ? [caminho] : [];
  });
}

const fontes = TELAS.flatMap((pasta) => codigo(join(RAIZ, pasta))).map((caminho) => ({
  arquivo: relative(RAIZ, caminho),
  texto: readFileSync(caminho, "utf8"),
}));

function usos(padrao: RegExp): Record<string, number> {
  return Object.fromEntries(
    fontes
      .map(({ arquivo, texto }) => [arquivo, texto.match(padrao)?.length ?? 0] as const)
      .filter(([, vezes]) => vezes > 0),
  );
}

const casca = ["Casca.swift", "PaineisDoSistema.swift"]
  .map((nome) => readFileSync(join(RAIZ, "apps/mac/App/Sources/Casca", nome), "utf8"))
  .join("\n");

const ATENDIDOS: {
  recurso: string;
  padrao: RegExp;
  naCasca?: string[];
  usos: Record<string, number>;
}[] = [
  {
    recurso: "escolher arquivo",
    padrao: /type=\{?"file"|type: "file"/g,
    naCasca: ["runOpenPanelWith"],
    usos: {
      // O Drive usa a escolha nativa; os campos só existem no navegador.
      "modules/arquivos/interface.tsx": 2,
      // Só a web monta o campo. No Mac, a porta da capa de livro abre o NSOpenPanel do Drive.
      "modules/biblioteca/lib/escolha-de-capa.tsx": 1,
      // Não é campo: o seletor dos controles do vídeo deixa de fora os de arquivo.
      "modules/biblioteca/lib/video.tsx": 1,
      // Painel do sistema.
      "modules/financas/lib/janela-de-extrato.tsx": 1,
      // Só a web monta o campo. No Mac, recorteNativo.escolher chama o NSOpenPanel do Drive.
      "modules/painel/lib/topo.tsx": 1,
      // No app a janela mostra a escolha nativa (ADR 0097).
      "modules/projetos/lib/janela-da-capa.tsx": 1,
      // O app usa o recorte nativo (ADR 0097).
      "packages/ui/recorte-de-arquivo.tsx": 1,
    },
  },
  {
    recurso: "imprimir",
    padrao: /window\.print\(/g,
    naCasca: ["window.print =", "printOperation"],
    usos: { "modules/cofre/lib/tela.tsx": 1 },
  },
  {
    recurso: "guardar arquivo da página",
    padrao: /\.download\s*=|\sdownload=/g,
    naCasca: ["shouldPerformDownload", "decideDestinationUsing"],
    usos: { "modules/cofre/lib/tela.tsx": 1 },
  },
  {
    recurso: "abrir janela por script",
    padrao: /window\.open\(/g,
    naCasca: ["createWebViewWith"],
    usos: {
      // No app a tela pede a Agenda no navegador antes de chegar aqui.
      "modules/agenda/lib/alterar-google.tsx": 1,
      "modules/agenda/lib/criar-google.tsx": 1,
      // Endereço https: navegador padrão.
      "modules/busca/lib/janela.tsx": 1,
      "modules/cofre/lib/aberto.tsx": 1,
    },
  },
  {
    recurso: "link em outra aba",
    padrao: /target="_blank"/g,
    naCasca: ["createWebViewWith", "pedeOAceite"],
    // Endereço de fora abre no navegador; do pacote, só o aceite (conferido abaixo).
    usos: {
      "modules/agenda/lib/detalhe-externo.tsx": 1,
      "modules/arquivos/lib/pesquisa-gmail.tsx": 1,
      "modules/biblioteca/lib/janela.tsx": 1,
      // Open Library, https: navegador padrão.
      "modules/biblioteca/lib/escolha-de-capa.tsx": 1,
      // A página da chave, https: navegador padrão. No app o formulário da chave nem aparece.
      "modules/clickup/lib/ajuda-da-chave.tsx": 1,
      "modules/clickup/lib/busca-tela.tsx": 1,
      "modules/clickup/lib/publicar.tsx": 2,
      "modules/conexoes/lib/drive-google.tsx": 1,
      "modules/conexoes/lib/navegacao-google.tsx": 1,
      "modules/conta/interface.tsx": 2,
      "modules/projetos/lib/pagina.tsx": 1,
      "modules/tarefas/lib/detalhe-origem.tsx": 1,
      "modules/tarefas/lib/nova-tarefa.tsx": 1,
      "modules/tarefas/lib/primeira-tarefa.tsx": 1,
      "packages/ui/confirmacao.tsx": 1,
    },
  },
  {
    recurso: "levar a janela a outro endereço",
    padrao: /location\.(assign|replace)\(|location\.href\s*=(?!=)/g,
    usos: {
      // Telas do próprio pacote. Uma delas é a volta do Cofre ao primeiro acesso: endereço de
      // tela recebe a mesma página do pacote (PacoteTests, com `/primeiro-acesso`).
      "apps/mac/pacote/casca.tsx": 5,
      // Caminho só do navegador: no app a tela oferece "no navegador".
      "modules/agenda/lib/alterar-google.tsx": 1,
      "modules/agenda/lib/criar-google.tsx": 1,
      "modules/conexoes/lib/drive-google.tsx": 1,
    },
  },
  {
    recurso: "copiar",
    padrao: /navigator\.clipboard\.writeText\(/g,
    // O pacote é contexto seguro: a área de transferência responde ao clique.
    usos: {
      "apps/mac/pacote/captura-presa.tsx": 1,
      "modules/captura/lib/janela.tsx": 1,
      "modules/cofre/lib/aberto.tsx": 3,
      "modules/cofre/lib/tela.tsx": 1,
      "modules/conta/lib/suporte.tsx": 1,
      "modules/notas/lib/nota.tsx": 1,
    },
  },
];

/** Diálogos do navegador não respondem no app. O Cofre está trocando os dele por diálogo na tela. */
const DIALOGOS_DO_COFRE: Record<string, number> = {
  "modules/cofre/lib/aberto.tsx": 2,
  "modules/cofre/lib/recomeco.tsx": 1,
  "modules/cofre/lib/tela.tsx": 2,
  "modules/cofre/lib/troca.tsx": 1,
};

const SEM_ATENDIMENTO =
  /window\.(alert|prompt)\(|requestFullscreen|new Audio\(|<(audio|video)\b|new Notification\(|showNotification|getUserMedia|navigator\.(geolocation|share)|onDrop=|onDragOver=|onDragStart=|show(OpenFile|SaveFile|Directory)Picker|execCommand\(/g;

describe("recursos do navegador nas telas do app de Mac", () => {
  it.each(ATENDIDOS)("$recurso: cada uso tem resposta no app", ({ padrao, naCasca, usos: de }) => {
    expect(usos(padrao)).toEqual(de);
    for (const trecho of naCasca ?? []) expect(casca).toContain(trecho);
  });

  it("não usa o que o app não atende", () => {
    expect(usos(SEM_ATENDIMENTO)).toEqual({});
  });

  it("não ganha diálogo do navegador", () => {
    for (const [arquivo, vezes] of Object.entries(usos(/window\.confirm\(/g)))
      expect(vezes, arquivo).toBeLessThanOrEqual(DIALOGOS_DO_COFRE[arquivo] ?? 0);
  });

  it("não aponta outra aba para uma tela do pacote que o app não abre", () => {
    const doPacote = fontes.flatMap(({ texto }) =>
      (texto.match(/<a\b[^>]*target="_blank"[^>]*>/g) ?? []).flatMap(
        (marca) => /href="(\/[^"]*)"/.exec(marca)?.[1] ?? [],
      ),
    );
    expect(new Set(doPacote)).toEqual(new Set(["/aceite"]));
  });
});
