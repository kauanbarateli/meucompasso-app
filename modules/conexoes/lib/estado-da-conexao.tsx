import { Icone } from "@app/ui";
import type { Contas } from "../contrato.ts";

type Conexao = Contas["conexoes"][number];

/**
 * Os oito estados de qualquer conexão. Onde o produto já tinha um nome ("Conectado", "Precisa
 * reconectar") ele fica, porque outras telas e a cópia dos dados falam do mesmo jeito. O desenho
 * muda junto com o nome: a cor só reforça.
 */
const ESTADOS = {
  nao_conectado: { rotulo: "Não conectado", icone: "plug", tom: "neutro" },
  conectando: { rotulo: "Conectando", icone: "sincronizando", tom: "neutro" },
  em_dia: { rotulo: "Conectado", icone: "concluido", tom: "bom" },
  atualizando: { rotulo: "Atualizando", icone: "repetir", tom: "neutro" },
  atrasado: { rotulo: "Atualização atrasada", icone: "relogio-leitura", tom: "atencao" },
  precisa_autorizar: { rotulo: "Precisa reconectar", icone: "permissao-aberta", tom: "atencao" },
  falta_permissao: { rotulo: "Conectado em parte", icone: "permissao", tom: "atencao" },
  desconectado: { rotulo: "Desconectando", icone: "offline", tom: "neutro" },
} as const;

export type EstadoDeConexao = keyof typeof ESTADOS;

const POR_SITUACAO = {
  conectando: "conectando",
  conectado: "em_dia",
  conectado_em_parte: "falta_permissao",
  atualizacao_atrasada: "atrasado",
  precisa_reconectar: "precisa_autorizar",
  desconectando: "desconectado",
} as const satisfies Record<Conexao["situacao"], EstadoDeConexao>;

/** Agenda do Google ligada que ainda não trouxe nada: é a única leitura em curso que se conhece. */
export function aguardaPrimeiraLeitura(conexao: Conexao) {
  return (
    conexao.servico === "google" &&
    (conexao.situacao === "conectado" || conexao.situacao === "conectado_em_parte") &&
    conexao.permissoes.some(
      ({ id, concedida, desligada }) => id === "consultar_calendarios" && concedida && !desligada,
    ) &&
    !conexao.atualizadaEm
  );
}

export function estadoDaConexao(conexao: Conexao): EstadoDeConexao {
  // Com permissão faltando, é isso que a pessoa precisa saber, mesmo com a leitura em curso.
  if (conexao.situacao === "conectado" && aguardaPrimeiraLeitura(conexao)) return "atualizando";
  return POR_SITUACAO[conexao.situacao];
}

export function oQueFaltaNoGoogle(permissoes: Conexao["permissoes"]) {
  const falta = (procurada: string) =>
    permissoes.some(({ id, concedida, desligada }) => id === procurada && !concedida && !desligada);
  if (falta("consultar_calendarios")) return "Falta permitir a consulta da agenda.";
  if (falta("consultar_eventos")) return "Falta permitir a consulta dos eventos.";
  return "Falta permitir as fotos dos participantes.";
}

/** Uma frase sobre o que mudou para a pessoa. Em dia não há o que explicar. */
export function fraseDoEstado(conexao: Conexao): string | null {
  switch (estadoDaConexao(conexao)) {
    case "conectando":
      return "Há uma autorização em aberto, ainda sem conclusão.";
    case "atualizando":
      return "A primeira leitura dos calendários está em andamento.";
    case "atrasado":
      return "A última leitura não terminou. O conteúdo anterior continua.";
    case "precisa_autorizar":
      return "O conteúdo desta conta deixou de aparecer.";
    case "falta_permissao":
      return conexao.servico === "google"
        ? oQueFaltaNoGoogle(conexao.permissoes)
        : "Há uma permissão que não foi concedida.";
    case "desconectado":
      return "A cópia daqui foi apagada. Falta o serviço confirmar.";
    default:
      return null;
  }
}

export function EstadoDaConexao({
  estado,
  complemento,
}: {
  estado: EstadoDeConexao;
  /** Vai na mesma linha, como a hora da última leitura. */
  complemento?: string;
}) {
  const { rotulo, icone, tom } = ESTADOS[estado];
  return (
    <span className="conexoes-situacao" data-tom={tom}>
      <Icone nome={icone} tamanho={16} />
      <span>
        {rotulo}
        {complemento && <span className="conexoes-complemento"> · {complemento}</span>}
      </span>
    </span>
  );
}
