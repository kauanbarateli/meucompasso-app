/**
 * Os destinos como o app os apresenta. A casca não importa a da Web; um teste cobra que as duas
 * listas sejam iguais.
 */
import { recusaDoNovoLivro } from "@app/biblioteca/contrato";
import type { DestinoNaTela } from "@app/captura/interface";
import { camposDaCapturaDeSessao } from "@app/estudos/interface";
import { lerValor, TAMANHO_DO_NOME } from "@app/financas/dominio";

const TITULO_DO_LIVRO = 200;

/** A primeira linha, quando ela cabe; maior que isso, a pessoa escreve. */
function primeiraLinha(texto: string, teto: number) {
  const linha = (texto.split("\n").find((parte) => parte.trim()) ?? "").trim();
  return [...linha].length <= teto ? linha : "";
}

const tituloDoLivro = (texto: string) => primeiraLinha(texto, TITULO_DO_LIVRO);
const nomeDaConta = (texto: string) => primeiraLinha(texto, TAMANHO_DO_NOME);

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
  {
    tipo: "contaapagar",
    rotulo: "Conta a pagar",
    icone: "carteira",
    endereco: "/financas",
    excluido: "A conta a pagar foi excluída.",
    // Excluir a conta é comando de Finanças, que nenhuma conversão leva junto (ADR 0058).
    semDesfazer: true,
    campos: [
      {
        nome: "name",
        rotulo: "Nome da conta",
        tipo: "texto",
        obrigatorio: true,
        maximo: TAMANHO_DO_NOME,
        inicial: nomeDaConta,
      },
      {
        nome: "amount_cents",
        rotulo: "Valor em R$",
        tipo: "dinheiro",
        obrigatorio: true,
        ler: lerValor,
        erro: "Digite um valor de R$ 0,01 a R$ 9.999.999,99.",
      },
      { nome: "due_on", rotulo: "Vencimento", tipo: "data", obrigatorio: true },
    ],
    consultas: ["contasDoMes", "contasDoPainel", "previsaoDoMes"],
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
    tipo: "sessao_de_estudo",
    rotulo: "Sessão de estudo",
    icone: "capelo",
    endereco: "/estudos",
    excluido: "A sessão foi desfeita.",
    semDesfazer: true,
    campos: camposDaCapturaDeSessao,
    consultas: ["sessoesDeEstudo"],
  },
];
