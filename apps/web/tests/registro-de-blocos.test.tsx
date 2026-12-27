import { type BlocoDoPainel, Painel } from "@app/painel/interface";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// A montagem é testada sem rede; o contexto de perfis não é fornecido.
vi.mock("@app/cliente/interface", async (original) => {
  const real = await original<typeof import("@app/cliente/interface")>();
  return {
    ...real,
    useConsulta: () => ({ dados: null }),
    useCliente: () => ({ relogio: { agora: () => "2026-03-16T12:00:00.000Z" } }),
    useConsultaDesligada: () => false,
    ProvedorDeConsultasDoBloco: ({
      children,
    }: {
      children: (reler: () => Promise<void>) => ReactNode;
    }) => children(async () => {}),
  };
});

const leitura = () => ({
  disponivel: false,
  fuso: null,
  demorado: false,
  atualizadoEm: null,
  tentarDeNovo: () => {},
});
const registro = {
  id: "prova",
  titulo: "Prova",
  Bloco: () => <p>Conteúdo de prova</p>,
  acompanhamento: { consulta: "leituraSintetica", useLeitura: leitura },
  lugar: { coluna: "larga", ordem: 1 },
} as const;
const desenhar = (blocos: readonly BlocoDoPainel[]) =>
  renderToStaticMarkup(<Painel blocos={blocos} />);

describe("montagem dos blocos", () => {
  it("recusa acompanhamento ausente", () => {
    const { acompanhamento: _omitido, ...semAcompanhamento } = registro;
    expect(() => desenhar([semAcompanhamento as unknown as BlocoDoPainel])).toThrow(
      /acompanhamento/i,
    );
  });
  it("recusa lugar ausente e inválido", () => {
    const { lugar: _omitido, ...semLugar } = registro;
    expect(() => desenhar([semLugar as unknown as BlocoDoPainel])).toThrow(/lugar/i);
    expect(() =>
      desenhar([{ ...registro, lugar: { coluna: "estreita", ordem: 0 } } as BlocoDoPainel]),
    ).toThrow(/lugar/i);
  });
  it("recusa dois blocos no mesmo lugar", () => {
    expect(() => desenhar([registro, { ...registro, id: "outro" }])).toThrow(/lugar/i);
  });
  it("aceita lugares distintos mesmo sem perfil salvo", () => {
    const html = desenhar([
      registro,
      { ...registro, id: "outro", lugar: { coluna: "estreita", ordem: 1 } },
    ]);
    expect(html.match(/Conteúdo de prova/g)).toHaveLength(2);
  });
});
