import { FalhaDeDados } from "@app/cliente/dados";
import { useCallback, useEffect, useRef, useState } from "react";

// Mesmo formato de copiaDoMac() em contracts/ponte-mac/v1/copia.md.
// A montagem injeta a porta. A janela nunca recebe um caminho completo.
export type Copia = { id: string; data: number; bytes: number; notas: boolean };
export type Estado = {
  pasta: string | null;
  ultima: Copia | null;
  chaveConfirmada: boolean;
  emAndamento: boolean;
  erro: string | null;
  anterior?: string;
};
export type Previa = {
  id: string;
  data: number;
  versao: number;
  registros: number;
  tarefas: number;
  fotos: number;
  notas: number;
  arquivos: number;
  pastas: number;
  temPastaDeNotas: boolean;
};
export type Resultado = { anterior: string | null; pastaNotas: string | null; reabrir: true };
export interface PortaDeCopia {
  estado(): Promise<Estado>;
  escolherPasta(): Promise<Estado | null>;
  copiarAgora(): Promise<Copia>;
  listar(): Promise<Copia[]>;
  mostrarChave(): Promise<string>;
  confirmarChave(chave: string): Promise<void>;
  conferir(chave: string): Promise<Previa | null>;
  restaurar(id: string, confirmado: true): Promise<Resultado | null>;
}

const mensagens = {
  sem_pasta: "Escolha uma pasta para guardar as cópias.",
  disco_ausente: "Conecte o disco das cópias ou escolha outra pasta.",
  sem_permissao: "Confira se você pode abrir a pasta e gravar arquivos nela.",
  sem_espaco: "Libere espaço no Mac ou no disco das cópias e tente de novo.",
  pasta_invalida: "Escolha uma pasta fora da pasta de notas e dos dados do app.",
  notas_indisponiveis: "Confira o acesso à pasta das notas e a todos os anexos.",
  origem_mudou: "Os arquivos mudaram. Termine a edição e tente de novo.",
  banco_ilegivel:
    "Não foi possível ler os dados locais. Confira a pasta de dados antes de continuar.",
  chave_invalida: "Confira a chave digitada e se ela corresponde à cópia.",
  copia_invalida: "Não foi possível conferir a cópia. Confira o arquivo ou escolha outro.",
  copia_incompleta: "O arquivo está incompleto. Escolha uma cópia inteira.",
  versao_mais_nova: "A cópia é de uma versão mais recente. Atualize o app e tente de novo.",
  confirmacao_invalida: "A confirmação perdeu a validade. Confira a cópia de novo.",
  reabrir_app: "Encerre e reabra o app para continuar.",
  em_andamento: "Outra operação está em andamento. Aguarde até ela terminar.",
  sem_resposta: "O Mac não respondeu. Atualize o estado das cópias antes de tentar de novo.",
};

export function codigoDaFalha(erro: unknown) {
  return erro instanceof FalhaDeDados && Object.hasOwn(mensagens, erro.codigo)
    ? erro.codigo
    : "sem_resposta";
}

export function orientar(codigo: string) {
  return Object.hasOwn(mensagens, codigo)
    ? mensagens[codigo as keyof typeof mensagens]
    : mensagens.sem_resposta;
}

const calendario = new Intl.DateTimeFormat("pt-BR", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
export const quando = (data: number) => calendario.format(data);

export type Saida = Resultado | "sem_resposta" | "reabrir_app";

// O motor diário pode terminar com Ajustes fechado. Uma leitura antiga nunca
// substitui o resultado de um comando nem volta a habilitar uma troca.
export function useCopia(porta?: PortaDeCopia) {
  const [estado, definir] = useState<Estado>();
  const [erro, avisar] = useState<string>();
  const [saida, encerrar] = useState<Saida>();
  const leitura = useRef(0);
  const [acao, mostrar] = useState<"pasta" | "copia" | "lista">();
  const bloqueada = useRef(false);
  const atualizar = useCallback(async () => {
    if (!porta || saida || bloqueada.current) return;
    const vez = ++leitura.current;
    try {
      const atual = await porta.estado();
      if (vez !== leitura.current) return;
      if (atual.erro === "reabrir_app") encerrar("reabrir_app");
      definir(atual);
      avisar(undefined);
    } catch (falha) {
      if (vez !== leitura.current) return;
      const codigo = codigoDaFalha(falha);
      if (codigo === "reabrir_app") encerrar(codigo);
      avisar(codigo);
    }
  }, [porta, saida]);
  const andamento = !!estado?.emAndamento;
  useEffect(() => {
    if (!porta || saida) return;
    void atualizar();
    const intervalo = window.setInterval(
      () => {
        if (!document.hidden) void atualizar();
      },
      andamento ? 2000 : 60000,
    );
    window.addEventListener("focus", atualizar);
    return () => {
      ++leitura.current;
      window.clearInterval(intervalo);
      window.removeEventListener("focus", atualizar);
    };
  }, [atualizar, porta, andamento, saida]);

  function suspender(valor: boolean) {
    bloqueada.current = valor;
    ++leitura.current;
  }
  const [falha, indicar] = useState<string>();
  const [aviso, informar] = useState("");
  const [historico, guardar] = useState<{
    pasta: string | null;
    ultima?: string | undefined;
    itens: Copia[];
  }>();
  const lista =
    historico &&
    estado &&
    historico.pasta === estado.pasta &&
    historico.ultima === estado.ultima?.id
      ? historico.itens
      : undefined;
  async function executar(tipo: NonNullable<typeof acao>) {
    if (!porta || !estado || erro || bloqueada.current || andamento || saida) return;
    bloqueada.current = true;
    ++leitura.current;
    mostrar(tipo);
    indicar(undefined);
    informar("");
    try {
      if (tipo === "pasta") {
        const escolha = await porta.escolherPasta();
        if (escolha) {
          if (
            estado.pasta &&
            (estado.pasta !== escolha.pasta || (estado.ultima && !escolha.ultima))
          )
            informar("As cópias antigas continuam no disco anterior.");
          definir(escolha);
          guardar(undefined);
        }
      } else if (tipo === "copia") {
        const nova = await porta.copiarAgora();
        definir({ ...estado, ultima: nova, erro: null });
        informar("Cópia salva e conferida.");
        guardar(undefined);
      } else {
        const itens = await porta.listar();
        guardar({ pasta: estado.pasta, ultima: estado.ultima?.id, itens });
      }
    } catch (e) {
      const codigo = codigoDaFalha(e);
      if (codigo === "reabrir_app") encerrar(codigo);
      indicar(codigo);
    } finally {
      bloqueada.current = false;
      mostrar(undefined);
      await atualizar();
    }
  }
  const problema = erro ?? falha ?? estado?.erro;
  const lembrete = problema
    ? "Confira a cópia de segurança"
    : estado && !estado.ultima && !andamento
      ? "Ainda não há cópia de segurança"
      : undefined;
  return {
    estado,
    saida,
    encerrar,
    erro,
    problema,
    lembrete,
    acao,
    aviso,
    lista,
    ocupado: !!acao || andamento,
    atualizar,
    executar,
    suspender,
    limpar() {
      indicar(undefined);
      informar("");
      guardar(undefined);
    },
    confirmar() {
      informar("");
      definir((atual) => atual && { ...atual, chaveConfirmada: true });
    },
  };
}
export type Controle = ReturnType<typeof useCopia>;
