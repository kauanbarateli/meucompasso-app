import { tipoDeGravura } from "@app/ui/gravuras";
import type { CenaDoTopo, EscolhaDoTopo } from "../dominio.ts";
import aurora from "./gravuras/aurora-painel.svg";
import baleia from "./gravuras/baleia-painel.svg";
import baloes from "./gravuras/baloes-painel.svg";
import casario from "./gravuras/casario-painel.svg";
import dunas from "./gravuras/dunas-painel.svg";
import farol from "./gravuras/farol-painel.svg";
import garca from "./gravuras/garca-painel.svg";
import trem from "./gravuras/trem-painel.svg";

// O empacotador do Mac devolve o endereço. O do site também fornece as dimensões.
const cenas = { farol, dunas, aurora, trem, garca, baloes, casario, baleia } satisfies Record<
  CenaDoTopo,
  string | { src: string }
>;
export function gravuraDaConta(escolha: EscolhaDoTopo) {
  if (
    escolha === "gravura_1" ||
    escolha === "gravura_2" ||
    escolha === "sem_imagem" ||
    escolha === "foto_propria"
  )
    return tipoDeGravura(escolha);
  const imagem = cenas[escolha];
  return typeof imagem === "string" ? imagem : imagem.src;
}
