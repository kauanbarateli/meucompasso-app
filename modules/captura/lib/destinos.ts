import type { NomeIcone } from "@app/ui";

export interface CampoDoDestino {
  nome: string;
  rotulo: string;
  tipo: "texto" | "numero";
  obrigatorio?: boolean;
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
  campos: readonly CampoDoDestino[];
  /** Consultas que mudam quando algo é criado ou desfeito lá. */
  consultas: readonly string[];
}

export type ValoresDoDestino = Readonly<Record<string, string>>;

export const valoresIniciais = (destino: DestinoNaTela, texto: string): ValoresDoDestino =>
  Object.fromEntries(destino.campos.map((campo) => [campo.nome, campo.inicial?.(texto) ?? ""]));

/** O que vai ao serviço, ou o primeiro campo que falta ou não serve. */
export function camposDoDestino(
  destino: DestinoNaTela,
  valores: ValoresDoDestino,
): { campos: Record<string, string | number | null> } | { erro: string; nome: string } {
  const campos: Record<string, string | number | null> = {};
  for (const { nome, rotulo, tipo, obrigatorio } of destino.campos) {
    const valor = (valores[nome] ?? "").trim();
    if (!valor) {
      if (obrigatorio) return { erro: `Preencha: ${rotulo}.`, nome };
      campos[nome] = null;
    } else if (tipo === "numero") {
      const numero = Number(valor);
      if (!/^\d+$/.test(valor) || !Number.isSafeInteger(numero)) {
        return { erro: `Use um número inteiro em: ${rotulo}.`, nome };
      }
      campos[nome] = numero;
    } else campos[nome] = valor;
  }
  return { campos };
}
