import { fuso } from "@app/base/tempo";
import { ResolverConflito } from "@app/tarefas/interface";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { EnvioNaTela, ResumoDoEnvio } from "../pacote/envio.ts";
import { DetalheDoEnvio, fraseDoEnvio, IndicadorDoEnvio } from "../pacote/indicador-do-envio.tsx";

const resumo = (novos: Partial<ResumoDoEnvio>): ResumoDoEnvio => ({
  situacao: "em_dia",
  esperando: 0,
  ultimaLeitura: "2026-03-16T14:00:00.000Z",
  proximaTentativa: null,
  conflitos: [],
  rascunhos: [],
  paradas: 0,
  capturas: [],
  ...novos,
});

const envioCom = (atual: ResumoDoEnvio): EnvioNaTela => ({
  resumo: () => atual,
  observar: () => () => {},
  tentarAgora: () => {},
  resolverConflito: async () => {},
  descartarRascunho: async () => {},
  criarDeNovo: async () => {},
});

const indicador = (novos: Partial<ResumoDoEnvio>) =>
  renderToStaticMarkup(<IndicadorDoEnvio envio={envioCom(resumo(novos))} />);

describe("indicador do envio", () => {
  it("em dia não mostra botão, e a região de anúncio já existe, vazia", () => {
    const tela = indicador({});

    expect(tela).not.toContain("<button");
    expect(tela).toMatch(/role="status"[^>]*><\/span>/);
  });

  it("com o que dizer, mostra o botão que abre a janela e anuncia sem pedir o foco", () => {
    const tela = indicador({ situacao: "sem_internet", esperando: 3 });

    expect(tela).toContain('aria-haspopup="dialog"');
    expect(tela).toMatch(/role="status"[^>]*>Sem internet</);
    expect(tela).not.toContain("autofocus");
  });

  it("fala em mudanças que esperam, sem termo técnico", () => {
    expect(fraseDoEnvio(resumo({ situacao: "sem_internet", esperando: 3 }))).toBe(
      "3 mudanças esperam a internet.",
    );
    expect(fraseDoEnvio(resumo({ situacao: "esperando", esperando: 1 }))).toBe(
      "1 mudança espera para sair.",
    );
  });

  it("o detalhe traz a última atualização, a próxima tentativa e o que espera a pessoa", () => {
    const tela = renderToStaticMarkup(
      <DetalheDoEnvio
        resumo={resumo({
          situacao: "precisa_de_voce",
          proximaTentativa: Date.parse("2026-03-16T14:05:00.000Z"),
          rascunhos: [{ id: "a", titulo: "Comprar café", escrito: {}, momento: "" }],
          paradas: 2,
        })}
        fuso={fuso("America/Sao_Paulo")}
        aoAbrir={() => {}}
      />,
    );

    expect(tela).toContain("Última atualização");
    expect(tela).toContain("11:00");
    expect(tela).toContain("Próxima tentativa");
    expect(tela).toContain("11:05");
    expect(tela).toContain("foi excluída em outro lugar");
    expect(tela).toContain("2 tarefas pedem atenção");
  });
});

it("mostra prazo e hora do conflito em uma escolha conjunta", () => {
  const tela = renderToStaticMarkup(
    <ResolverConflito
      conflito={{
        id: "tarefa",
        titulo: "Sintética",
        operacao: "operação",
        campos: [
          {
            campo: "due_on",
            meu: "2026-03-21",
            outro: null,
            meuMomento: "2026-03-16T14:00:00.000Z",
            outroMomento: null,
          },
          {
            campo: "due_time",
            meu: "10:00",
            outro: null,
            meuMomento: "2026-03-16T14:00:00.000Z",
            outroMomento: null,
          },
        ],
      }}
      fuso={fuso("America/Sao_Paulo")}
      aoSalvar={() => {}}
      aoVoltar={() => {}}
    />,
  );
  expect(tela.match(/<fieldset/g)).toHaveLength(1);
  expect(tela).toContain("Prazo e hora");
  expect(tela).toContain("10:00");
  expect(tela).toContain("Sem data");
});
