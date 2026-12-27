import { camposDoDestino } from "@app/captura/interface";
import { expect, it } from "vitest";
import { DESTINOS_NA_TELA } from "../../web/telas/destinos-na-tela.ts";
import { DESTINOS_DA_CAPTURA } from "../pacote/destinos-da-captura.ts";

const comparavel = (destinos: typeof DESTINOS_DA_CAPTURA) =>
  destinos.map((destino) => ({
    ...destino,
    campos: destino.campos.map(({ inicial, ...campo }) => ({
      ...campo,
      inicial: inicial?.("Primeira linha\nsegunda"),
    })),
  }));

it("o livro que o serviço recusaria não sai do aparelho", () => {
  const livro = DESTINOS_DA_CAPTURA.find(({ tipo }) => tipo === "livro");
  if (!livro) throw new Error("Falta o destino Livro.");
  const valores = { title: "Livro sintético", page_count: "100", initial_page: "200" };

  expect(camposDoDestino(livro, valores)).toEqual({
    nome: "initial_page",
    erro: "A página não pode passar do total do livro.",
  });
  expect(camposDoDestino(livro, { ...valores, page_count: "0", initial_page: "" })).toMatchObject({
    nome: "page_count",
  });
  expect(camposDoDestino(livro, { ...valores, initial_page: "100" })).toHaveProperty("campos");
});

it("a conta a pagar lê o valor como Finanças, e pede o vencimento", () => {
  const conta = DESTINOS_DA_CAPTURA.find(({ tipo }) => tipo === "contaapagar");
  if (!conta) throw new Error("Falta o destino Conta a pagar.");
  const valores = { name: "Energia sintética", amount_cents: "R$ 1.148,50", due_on: "2026-03-25" };

  expect(camposDoDestino(conta, valores)).toEqual({
    campos: { name: "Energia sintética", amount_cents: 114_850, due_on: "2026-03-25" },
  });
  expect(camposDoDestino(conta, { ...valores, amount_cents: "1,148.50" })).toMatchObject({
    nome: "amount_cents",
    erro: "Digite um valor de R$ 0,01 a R$ 9.999.999,99.",
  });
  expect(camposDoDestino(conta, { ...valores, due_on: "" })).toMatchObject({ nome: "due_on" });
});

it("o app e a Web apresentam os mesmos destinos da captura", () => {
  expect(comparavel(DESTINOS_DA_CAPTURA)).toEqual(comparavel(DESTINOS_NA_TELA));
});

it("a captura pede curso, matéria e confirmação para mais de quatro horas", () => {
  const sessao = DESTINOS_DA_CAPTURA.find(({ tipo }) => tipo === "sessao_de_estudo");
  if (!sessao) throw new Error("Falta o destino de estudo.");
  const curso = "01990000-0000-7000-8000-000000000001";
  const materia = "01990000-0000-7000-8000-000000000002";
  const dados = {
    items: [
      {
        id: curso,
        state: JSON.stringify({
          name: "Curso",
          project_id: null,
          notebook_id: null,
          subjects: [
            {
              id: materia,
              name: "Matéria",
              subject: "",
              status: "a_comecar",
              icon: "book",
              exam_name: null,
              exam_on: null,
              lessons: [],
            },
          ],
        }),
      },
    ],
  };
  const cursoCampo = sessao.campos.find(({ nome }) => nome === "course_id");
  const materiaCampo = sessao.campos.find(({ nome }) => nome === "subject_id");
  expect(cursoCampo?.opcoes?.montar(dados, {})).toEqual([{ valor: curso, rotulo: "Curso" }]);
  expect(materiaCampo?.opcoes?.montar(dados, { course_id: curso })).toEqual([
    { valor: materia, rotulo: "Matéria" },
  ]);
  const valores = { course_id: curso, subject_id: materia, day: "2026-12-22", minutes: "241" };
  expect(camposDoDestino(sessao, valores)).toMatchObject({ nome: "confirmed" });
  expect(camposDoDestino(sessao, { ...valores, confirmed: "sim" })).toMatchObject({
    campos: { minutes: 241, confirmed: "sim" },
  });
});
