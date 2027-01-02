"use client";

const Bloco = () => null;
const Contador = () => null;
export const blocoDoCofre = {
  id: "cofre",
  titulo: "Cofre",
  Bloco,
  lugar: { coluna: "larga", ordem: 9 },
  acompanhamento: { consulta: "situacaoDoCofre", useLeitura: () => null },
};
export const tela = { id: "cofre", Contador, Tela: Bloco };
