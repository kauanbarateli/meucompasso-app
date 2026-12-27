/**
 * Os destinos como o app os apresenta. A casca não importa a da Web; um teste cobra que as duas
 * listas sejam iguais.
 */
import { recusaDoNovoLivro } from "@app/biblioteca/contrato";
import type { DestinoNaTela } from "@app/captura/interface";

const TITULO_DO_LIVRO = 200;

/** A primeira linha, quando ela cabe num título; maior que isso, a pessoa escreve. */
function tituloDoLivro(texto: string) {
  const linha = (texto.split("\n").find((parte) => parte.trim()) ?? "").trim();
  return [...linha].length <= TITULO_DO_LIVRO ? linha : "";
}

export const DESTINOS_DA_CAPTURA: readonly DestinoNaTela[] = [
  {
    tipo: "tarefa",
    rotulo: "Tarefa",
    icone: "tarefas",
    endereco: "/tarefas",
    excluido: "A tarefa foi excluída.",
    campos: [],
    consultas: ["listaDeTarefas", "tarefasDeHoje"],
  },
  {
    tipo: "nota",
    rotulo: "Nota",
    icone: "arquivo",
    endereco: "/notas",
    excluido: "A nota foi excluída.",
    campos: [],
    consultas: ["notas", "cadernos"],
  },
  {
    tipo: "livro",
    rotulo: "Livro",
    icone: "biblioteca",
    endereco: "/biblioteca",
    excluido: "O livro foi excluído.",
    campos: [
      {
        nome: "title",
        rotulo: "Título do livro",
        tipo: "texto",
        obrigatorio: true,
        inicial: tituloDoLivro,
      },
      { nome: "author", rotulo: "Autor (opcional)", tipo: "texto" },
      { nome: "edition", rotulo: "Edição (opcional)", tipo: "texto" },
      { nome: "page_count", rotulo: "Total de páginas (opcional)", tipo: "numero" },
      { nome: "initial_page", rotulo: "Página em que você está (opcional)", tipo: "numero" },
    ],
    recusa: recusaDoNovoLivro,
    consultas: ["resumoDaBiblioteca", "leituraAtual"],
  },
];
