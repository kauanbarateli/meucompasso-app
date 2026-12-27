/** OP-04: a página de situação diz o que está fora e quando volta, sem motivo nem anotação. */
import { instante } from "@app/base/tempo";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PaginaDeSituacao } from "../telas/situacao.tsx";

const AGORA = "2026-12-27T12:00:00.000Z";
const nomes = { tarefas: "Tarefas" };
const pagina = (desligados: Parameters<typeof PaginaDeSituacao>[0]["desligados"]) =>
  renderToStaticMarkup(<PaginaDeSituacao desligados={desligados} nomes={nomes} agora={AGORA} />);
const desligamento = (previsao: string) =>
  ({
    tipo: "module",
    alvo: "tarefas",
    motivo: "seguranca",
    previsao: instante(previsao),
  }) as const;

describe("situação do serviço", () => {
  it("diz a área e a previsão no horário de Brasília, e não diz o motivo", () => {
    const html = pagina([desligamento("2026-12-27T18:00:00.000Z")]);

    expect(html).toContain("Tarefas");
    expect(html).toContain("27/12, 15:00");
    expect(html).not.toContain("seguranca");
  });

  it("não promete hora que já passou", () => {
    expect(pagina([desligamento("2026-12-27T11:00:00.000Z")])).toContain("A previsão passou");
  });

  it("separa nada desligado de não saber", () => {
    expect(pagina([])).toContain("Não há nada desligado");
    expect(pagina(null)).toContain("Não foi possível consultar");
  });
});
