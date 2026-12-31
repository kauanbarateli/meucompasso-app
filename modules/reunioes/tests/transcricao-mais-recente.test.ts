import { expect, it } from "vitest";
import { transcricaoMaisRecente } from "../dominio.ts";

it("entre as contas do mesmo evento, abre a transcrição que começou por último", () => {
  const antiga = { document_id: "antiga", started_at: "2026-12-26T10:00:00.000Z" };
  const nova = { document_id: "nova", started_at: "2026-12-26T10:05:00.000Z" };
  const semHora = { document_id: "sem hora", started_at: null };
  const nenhuma = { document_id: null };
  expect(transcricaoMaisRecente([antiga, nenhuma, nova])).toBe("nova");
  expect(transcricaoMaisRecente([nova, antiga])).toBe("nova");
  expect(transcricaoMaisRecente([semHora, antiga])).toBe("antiga");
  expect(transcricaoMaisRecente([nenhuma, semHora])).toBe("sem hora");
  expect(transcricaoMaisRecente([nenhuma])).toBeNull();
});
