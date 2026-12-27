import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  EscolhaDaCopiaGoogle,
  type SituacaoDaCopiaGoogle,
} from "../lib/escolha-da-copia-google.tsx";

function desenhar(situacao: SituacaoDaCopiaGoogle) {
  return renderToStaticMarkup(
    <EscolhaDaCopiaGoogle
      nome="Documento sintético"
      situacao={situacao}
      acionador={null}
      fechar={vi.fn()}
      vincular={vi.fn()}
      copiar={vi.fn()}
      tentarNovamente={vi.fn()}
    />,
  );
}

describe("escolha entre cópia e vínculo", () => {
  it("explica a consequência, oferece formatos e exige confirmação inclusive para conta desconhecida", () => {
    const html = desenhar({ tipo: "escolha", podeBaixar: true, documentoGoogle: true });
    expect(html).toContain("Alterações no original não mudam a cópia");
    expect(html).toContain("Editável");
    expect(html).toContain("Quando não conseguimos verificar a conta");
    expect(html).toMatch(/disabled=""[^>]*>Guardar cópia/);
  });
  it("recusa download proibido e oferece vincular", () => {
    const html = desenhar({ tipo: "escolha", podeBaixar: false, documentoGoogle: false });
    expect(html).toContain("não permite baixá-lo");
    expect(html).toContain("Vincular arquivo");
    expect(html).not.toContain("Guardar cópia");
  });
  it("explica o limite da exportação e oferece vínculo", () => {
    const html = desenhar({ tipo: "falhou", motivo: "exportacao_grande" });
    expect(html).toContain("ultrapassa 10 MB");
    expect(html).toContain("Vincular arquivo");
  });
  it.each([
    [{ tipo: "carregando" }, "Conferindo o arquivo"],
    [{ tipo: "copiando" }, "Copiando arquivo"],
    [{ tipo: "pronta" }, "Cópia pronta"],
    [{ tipo: "falhou", motivo: "outra" }, "Tente de novo"],
  ] as const)("apresenta $tipo", (situacao, texto) => {
    expect(desenhar(situacao)).toContain(texto);
  });
});
