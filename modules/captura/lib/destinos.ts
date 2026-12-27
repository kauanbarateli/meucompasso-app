import { formatarReais } from "@app/base/dinheiro";
import type { NomeIcone } from "@app/ui";
import type { ResumoDasCapturas } from "../contrato.ts";

export interface CampoDoDestino {
  nome: string;
  rotulo: string;
  tipo: "texto" | "numero" | "dinheiro" | "data" | "escolha";
  /** A montagem fornece a consulta e interpreta suas opções. */
  opcoes?: {
    consulta?: string;
    montar(dados: unknown, valores: ValoresDoDestino): readonly { valor: string; rotulo: string }[];
  };
  dependeDe?: string;
  aparece?(valores: ValoresDoDestino): boolean;
  obrigatorio?: boolean;
  /** Quantas letras o módulo de destino aceita. */
  maximo?: number;
  /** A leitura do digitado, quando é do módulo de destino. Nulo é valor que não serve. */
  ler?(valor: string): number | null;
  /** O que dizer quando a leitura devolve nulo. */
  erro?: string;
  /** O que o campo já traz, tirado do texto capturado. */
  inicial?(texto: string): string;
}

/** Como a tela apresenta um destino. Quem monta entrega a lista; a captura não conhece nenhum. */
export interface DestinoNaTela {
  /** O mesmo nome com que o serviço o registrou. */
  tipo: string;
  rotulo: string;
  icone: NomeIcone;
  /** A tela em que o que foi criado aparece. */
  endereco: string;
  excluido: string;
  /** O serviço não desfaz esta conversão: a tela não oferece. */
  semDesfazer?: true;
  campos: readonly CampoDoDestino[];
  /** As regras do módulo de destino, que o serviço também aplica. */
  recusa?(
    campos: Readonly<Record<string, string | number | null>>,
  ): { nome: string; mensagem: string } | null;
  /** Consultas que mudam quando algo é criado ou desfeito lá. */
  consultas: readonly string[];
}

export type ValoresDoDestino = Readonly<Record<string, string>>;

/**
 * O que a captura virou de fato, quando não é o que acabou de ser pedido: outro aparelho chegou
 * antes, e o serviço deu a conversão por feita.
 */
export function destinoQueJaHavia(lidas: ResumoDasCapturas, captura: string, pedido: string) {
  const destino = lidas.convertidas.find(({ id }) => id === captura)?.destination;
  return destino && destino.id !== pedido ? destino : null;
}

/**
 * O aviso de quem pediu o destino e encontrou a captura já convertida. `real` é o que ela virou,
 * se deu para ler. Sem `naoGravado`, o pedido foi só repetido e não há o que conferir.
 */
export function avisoDeJaConvertida(
  destinos: readonly DestinoNaTela[],
  pedido: DestinoNaTela,
  real: string | undefined,
  naoGravado: Record<string, string | number | null> | undefined,
): { texto: string; erro?: boolean; conferir?: string } {
  const tipo = destinos.find((opcao) => opcao.tipo === real);
  const virou = real
    ? `tinha virado ${tipo?.rotulo.toLowerCase() ?? "outro registro"}`
    : "tinha sido convertida";
  const texto = `Esta captura já ${virou}. Nada novo foi criado.`;
  if (!naoGravado || !pedido.campos.length) return { texto };
  const dinheiro = pedido.campos.find((campo) => campo.tipo === "dinheiro");
  const centavos = dinheiro && naoGravado[dinheiro.nome];
  const valor = typeof centavos === "number" ? formatarReais(centavos) : null;
  // Virou outra coisa: o pedido ficou de fora. Virou o mesmo: o gravado pode ser outro.
  const falta =
    real && real !== pedido.tipo
      ? `O que você pediu agora (${pedido.rotulo.toLowerCase()}${valor ? `, ${valor}` : ""}) não foi gravado.`
      : valor
        ? `Nada foi gravado agora: confira se o valor é ${valor}.`
        : "O que foi digitado agora não foi gravado: confira.";
  return { texto: `${texto} ${falta}`, erro: true, conferir: (tipo ?? pedido).endereco };
}

export const valoresIniciais = (destino: DestinoNaTela, texto: string): ValoresDoDestino =>
  Object.fromEntries(destino.campos.map((campo) => [campo.nome, campo.inicial?.(texto) ?? ""]));

/** O que vai ao serviço, ou o primeiro campo que falta ou não serve. */
export function camposDoDestino(
  destino: DestinoNaTela,
  valores: ValoresDoDestino,
): { campos: Record<string, string | number | null> } | { erro: string; nome: string } {
  const campos: Record<string, string | number | null> = {};
  for (const { nome, rotulo, tipo, obrigatorio, ler, erro, aparece } of destino.campos) {
    if (aparece && !aparece(valores)) continue;
    const valor = (valores[nome] ?? "").trim();
    if (!valor) {
      if (obrigatorio) return { erro: `Preencha: ${rotulo}.`, nome };
      campos[nome] = null;
    } else if (ler) {
      const lido = ler(valor);
      if (lido === null) return { erro: erro ?? `Confira: ${rotulo}.`, nome };
      campos[nome] = lido;
    } else if (tipo === "numero") {
      const numero = Number(valor);
      if (!/^\d+$/.test(valor) || !Number.isSafeInteger(numero)) {
        return { erro: `Use um número inteiro em: ${rotulo}.`, nome };
      }
      campos[nome] = numero;
    } else campos[nome] = valor;
  }
  const recusa = destino.recusa?.(campos);
  return recusa ? { erro: recusa.mensagem, nome: recusa.nome } : { campos };
}
