import { expect, it } from "vitest";
import { criarMedidorDeAtividade } from "../atividade.ts";

const a = "00000000-0000-7000-8000-000000000001";
const b = "00000000-0000-7000-8000-000000000002";

it("estima janelas de atividade existentes sem agendar chamadas e separa o uso compartilhado", () => {
  const medidor = criarMedidorDeAtividade(300_000);
  medidor.observar({ instante: 0, tipo: "visita", referencia: a });
  medidor.observar({ instante: 120_000, tipo: "consulta", referencia: b });
  medidor.observar({ instante: 420_000, tipo: "consulta", referencia: null });
  medidor.observar({ instante: 900_000, tipo: "consulta", referencia: a });
  const resumo = medidor.resumo(1_020_000);
  expect(resumo.acordado_ms).toBe(840_000);
  expect(resumo.despertares_compartilhados).toBe(1);
  expect(resumo.por_pessoa).toEqual([
    { referencia: a, visitas: 1, consultas: 1, despertares: 2 },
    { referencia: b, visitas: 0, consultas: 1, despertares: 0 },
  ]);
  expect(resumo.natureza).toBe("estimado");
});

it("não atribui tempos pessoais nem aceita dados privados ou eventos fora de ordem", () => {
  const medidor = criarMedidorDeAtividade(300_000);
  medidor.observar({ instante: 500, tipo: "consulta", referencia: a });
  expect(() => medidor.observar({ instante: 499, tipo: "visita", referencia: a })).toThrow();
  expect(() => medidor.observar({ instante: 600, tipo: "visita", referencia: "nome" })).toThrow();
  expect(medidor.resumo(600).por_pessoa).toEqual([
    { referencia: a, visitas: 0, consultas: 1, despertares: 1 },
  ]);
});
