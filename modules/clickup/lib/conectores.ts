/**
 * Do conector do ClickUp, o que a versão local usa. A área não importa `@app/conectores`: quem
 * monta o app entrega as funções de lá, e o compilador confere se ainda têm esta forma.
 */
export type Transportar = (pedido: Request) => Promise<Response>;

interface Pedido {
  acesso: string;
  sinal: AbortSignal;
  transportar: Transportar;
}

export type Lido<T> =
  | { situacao: "ok"; dados: T }
  | { situacao: "limite"; esperarSegundos: number | null }
  | { situacao: "revogada" };

export type Leitura<T> =
  | { situacao: "ok"; dados: T }
  | { situacao: "sem_acesso" }
  | { situacao: "limite"; esperarSegundos: number };

interface Nomeado {
  id: string;
  nome: string;
}

export interface TarefaDaPagina {
  id: string;
  titulo: string;
  descricao: string;
  espaco: string;
  lista: string;
  situacao: string;
  tipo: string;
  prazo: string | null;
  fechadaEm: string | null;
  responsaveis: readonly string[];
  url: string | null;
}

export interface TarefaEncontrada {
  id: string;
  titulo: string;
  workspace: string;
  espaco: string;
  lista: Nomeado;
  responsaveis: readonly string[];
  situacao: string;
  tipo: string;
  prazo: string | null;
  url: string | null;
}

export interface TarefaNaOrigem {
  id: string;
  titulo: string;
  responsaveis: readonly string[];
  lista: string;
  situacao: string;
  tipo: string;
  prazo: string | null;
  fechadaEm: string | null;
  descricao: string;
  markdown: string;
  atualizadaEm: string | null;
}

export interface PedidoExterno {
  chave: string;
  tipo: string;
  titular: string;
  conta: string;
  alvo: string;
  mudancas: readonly { campo: string; antes: string | null; depois: string | null }[];
  versaoObservada: string | null;
  chamadoEm?: string | null;
}

export type RespostaExterna =
  | { situacao: "feito" }
  | { situacao: "versao_mudou"; versao: string; atual: Record<string, string | null> }
  | { situacao: "nao_enviado"; motivo: string }
  | { situacao: "sem_permissao" }
  | { situacao: "recusado"; motivo: "list_changed" | "rejected" }
  | { situacao: "limite_de_uso"; esperarSegundos: number; semResposta?: true };

export type Conferencia =
  { situacao: "encontrado" } | { situacao: "nada_mudou" } | { situacao: "nao_da_para_provar" };

export interface ConectorDoClickUp {
  executar(pedido: PedidoExterno, sinal: AbortSignal): Promise<RespostaExterna>;
  /** Só a publicação: confere na origem se a proposta ainda pode ser enviada, sem enviar. */
  revalidar?(pedido: PedidoExterno, sinal: AbortSignal): Promise<RespostaExterna>;
  conferir(pedido: PedidoExterno, sinal: AbortSignal): Promise<Conferencia>;
}

export interface ConfiguracaoDaLista {
  campos: {
    id: string;
    nome: string;
    tipo: string;
    obrigatorio: boolean;
    opcoes: { id: string; nome: string; ordem: number | null }[];
  }[];
  membros: Nomeado[];
  acompanhantes: string[] | null;
  responsaveisDaLista: string[] | null;
}

export interface ConectoresDoClickUp {
  lerIdentidade(pedido: Pedido): Promise<Lido<string>>;
  listarWorkspaces(pedido: Pedido): Promise<Lido<Nomeado[]>>;
  listarEspacos(pedido: Pedido & { workspace: string }): Promise<Lido<Nomeado[]>>;
  listarPastas(pedido: Pedido & { espaco: string }): Promise<Lido<Nomeado[]>>;
  listarListas(pedido: Pedido & { espaco: string; pasta?: string }): Promise<Lido<Nomeado[]>>;
  lerPagina(
    pedido: Pedido & {
      workspace: string;
      responsavel: string;
      pagina: number;
      fechadasDesde: string;
    },
  ): Promise<Lido<{ tarefas: TarefaDaPagina[]; proxima: number | null }>>;
  procurarPagina(
    pedido: Pedido & { workspace: string; pagina: number } & (
        | { listas: readonly string[] }
        | { espacos: readonly string[] }
      ),
  ): Promise<Lido<{ tarefas: TarefaEncontrada[]; proxima: number | null }>>;
  /** Para a busca: nulo quando a conta não alcança a tarefa. */
  encontrarTarefa(pedido: Pedido & { tarefa: string }): Promise<Lido<TarefaEncontrada | null>>;
  /** Para alterar: com o markdown e a hora da última mudança. */
  lerTarefa(pedido: Pedido & { tarefa: string }): Promise<Leitura<TarefaNaOrigem>>;
  lerPessoas(
    pedido: Pedido & { workspace: string },
  ): Promise<Leitura<{ identidade: string; pessoas: Nomeado[] }>>;
  listarSituacoes(
    pedido: Pedido & { lista: string },
  ): Promise<Leitura<{ nome: string; tipo: string }[]>>;
  lerConfiguracaoDaLista(pedido: Pedido & { lista: string }): Promise<ConfiguracaoDaLista>;
  lerPessoasDaTarefa(
    pedido: Pedido & { tarefa: string },
  ): Promise<{ responsaveis: string[] | null; acompanhantes: string[] | null }>;
  criarConector(portas: {
    transportar: Transportar;
    comAcesso(
      titular: string,
      conexao: string,
      usar: (acesso: string) => Promise<void>,
    ): Promise<boolean>;
  }): ConectorDoClickUp;
}
