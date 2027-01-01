import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Vitrine } from "../vitrine-interface";

describe("vitrine de componentes", () => {
  it("apresenta controles identificados e estados para a abertura", () => {
    const pagina = renderToStaticMarkup(<Vitrine />);
    expect(pagina).toContain("Criar tarefa");
    expect(pagina).toContain("Título da tarefa");
    expect(pagina).toContain("Sem tarefas");
  });
});
