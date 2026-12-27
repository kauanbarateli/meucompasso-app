import { expect, it } from "vitest";
import { tituloDaNota as tituloDoMac } from "../../mac/pacote/acoes-da-agenda.tsx";
import { tituloDaNota as tituloDaWeb } from "../telas/acoes-da-agenda.tsx";

it.each([tituloDaWeb, tituloDoMac])(
  "prepara o título para uma nota sem perder caracteres válidos",
  (titulo) => {
    expect(titulo("Linha\nseguinte\tcom controle\u0000")).toBe("Linha seguinte com controle");
    expect(titulo("\u0000\t ")).toBe("Sem título");
    expect(titulo(`${"🟦".repeat(200)}fim`)).toBe("🟦".repeat(200));
    expect(titulo(`fim\ud800`)).toBe("fim");
  },
);
