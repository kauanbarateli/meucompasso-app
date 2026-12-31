/**
 * O texto por salvar de uma nota no rascunho protegido do navegador, inclusive o recusado que
 * ainda não tem o recibo do segundo comando. Some quando o serviço o recebe. No Mac não há
 * provedor: a fila do aparelho é quem guarda.
 */
import { LIMITE_DA_NOTA_NO_RASCUNHO, type RascunhoProtegido } from "@app/cliente/rascunho";
import { type PortaDeRascunhos, useRascunhoProtegido } from "@app/cliente/rascunhos-interface";
import { LIMITES } from "../contrato.ts";
import type { Rascunho, Salvamento } from "./salvamento.ts";

export type Gaveta = "nova-nota" | "detalhe-nota";

/** O que uma edição já mandou para o rascunho: só ela o tira de lá. */
export interface NoRascunho {
  tentadas: Set<Gaveta>;
  guardadas: Set<Gaveta>;
}

export const semRascunho = (): NoRascunho => ({ tentadas: new Set(), guardadas: new Set() });

const registroDa = (gaveta: Gaveta, id: string) => (gaveta === "nova-nota" ? null : id);

const igual = (salvo: RascunhoProtegido, texto: Rascunho) =>
  salvo.titulo === texto.title && salvo.descricao === texto.content;

/**
 * Depois de cada mudança: o que o serviço já tem sai do rascunho, e a nota criada deixa a gaveta
 * de nota nova. `descartada` tira tudo, porque a pessoa jogou o texto fora.
 */
export function soltarDoRascunho(
  porta: PortaDeRascunhos | null,
  salvamento: Salvamento,
  { tentadas, guardadas }: NoRascunho,
  descartada = false,
) {
  if (!porta) return;
  for (const gaveta of tentadas) {
    const criada = gaveta === "nova-nota" && salvamento.versao() !== null;
    if (!descartada && !criada && salvamento.pendente()) continue;
    tentadas.delete(gaveta);
    guardadas.delete(gaveta);
    void porta.remover(gaveta, registroDa(gaveta, salvamento.id)).catch(() => false);
  }
}

export function useRascunhoDaNota({
  salvamento,
  noRascunho,
  ativo,
  aoRetomar,
}: {
  salvamento: Salvamento;
  noRascunho: NoRascunho;
  ativo: boolean;
  /** A pessoa pediu o texto guardado de volta. */
  aoRetomar: (texto: Rascunho, versaoVista: number | null) => void;
}) {
  const texto = salvamento.rascunho();
  const versao = salvamento.versao();
  const gaveta: Gaveta = versao === null ? "nova-nota" : "detalhe-nota";
  const registro = registroDa(gaveta, salvamento.id);
  const grande =
    texto.content.length > LIMITE_DA_NOTA_NO_RASCUNHO || texto.title.length > LIMITES.titulo;
  const atual: RascunhoProtegido | null =
    salvamento.pendente() && !grande
      ? {
          tela: gaveta,
          registro,
          versao,
          titulo: texto.title,
          descricao: texto.content,
          prazo: null,
          hora: null,
        }
      : null;
  const estado = useRascunhoProtegido({
    tela: gaveta,
    registro,
    atual,
    ativo,
    oferecer(salvo) {
      // Escrito por esta edição, o que está na memória é igual ou mais novo.
      if (noRascunho.guardadas.has(gaveta)) return false;
      if (!igual(salvo, salvamento.rascunho())) return true;
      // O serviço já o recebeu e o recibo se perdeu junto com a página.
      if (!salvamento.pendente()) void estado.porta?.remover(gaveta, registro);
      return false;
    },
    aoContinuar(salvo) {
      // Texto de uma nota que ainda não existia não vai por cima de uma que já existe.
      if (salvo.versao === null && versao !== null) return false;
      aoRetomar({ title: salvo.titulo, content: salvo.descricao }, salvo.versao);
      return true;
    },
  });
  // Rascunho ainda sem escolha não é desta edição, e ela não o tira de lá. Antes de a gaveta ser
  // lida (a chave ainda vem do serviço), não se sabe se há um: nada é marcado.
  if (!estado.oferta && atual && ativo && (estado.lida || estado.guardado))
    noRascunho.tentadas.add(gaveta);
  if (estado.guardado) noRascunho.guardadas.add(gaveta);
  return { estado, grande: grande && salvamento.pendente() };
}
