/** Arquivos novos e obrigatórios. Gerar com conheca:imagens antes da compilação. */
import habitosEstreitoClaro from "./habitos-estreito-claro.webp";
import habitosEstreitoGrafite from "./habitos-estreito-grafite.webp";
import habitosLargoClaro from "./habitos-largo-claro.webp";
import habitosLargoGrafite from "./habitos-largo-grafite.webp";
import painelEstreitoClaro from "./painel-estreito-claro.webp";
import painelEstreitoGrafite from "./painel-estreito-grafite.webp";
import painelLargoClaro from "./painel-largo-claro.webp";
import painelLargoGrafite from "./painel-largo-grafite.webp";
import projetosEstreitoClaro from "./projetos-estreito-claro.webp";
import projetosEstreitoGrafite from "./projetos-estreito-grafite.webp";
import projetosLargoClaro from "./projetos-largo-claro.webp";
import projetosLargoGrafite from "./projetos-largo-grafite.webp";
import tarefasEstreitoClaro from "./tarefas-estreito-claro.webp";
import tarefasEstreitoGrafite from "./tarefas-estreito-grafite.webp";
import tarefasLargoClaro from "./tarefas-largo-claro.webp";
import tarefasLargoGrafite from "./tarefas-largo-grafite.webp";

export const imagens = {
  habitos: {
    largo: { claro: habitosLargoClaro, grafite: habitosLargoGrafite },
    estreito: { claro: habitosEstreitoClaro, grafite: habitosEstreitoGrafite },
  },
  painel: {
    largo: { claro: painelLargoClaro, grafite: painelLargoGrafite },
    estreito: { claro: painelEstreitoClaro, grafite: painelEstreitoGrafite },
  },
  projetos: {
    largo: { claro: projetosLargoClaro, grafite: projetosLargoGrafite },
    estreito: { claro: projetosEstreitoClaro, grafite: projetosEstreitoGrafite },
  },
  tarefas: {
    largo: { claro: tarefasLargoClaro, grafite: tarefasLargoGrafite },
    estreito: { claro: tarefasEstreitoClaro, grafite: tarefasEstreitoGrafite },
  },
};
