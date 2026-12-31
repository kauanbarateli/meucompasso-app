import litoral from "./gravura-1.svg";
import serra from "./gravura-2.svg";

/** A mesma paisagem no Painel e na prévia de Aparência, no site e no pacote. */
export function tipoDeGravura(escolha: "gravura_1" | "gravura_2" | "foto_propria" | "sem_imagem") {
  const arte = escolha === "gravura_2" ? serra : litoral;
  return typeof arte === "string" ? arte : arte.src;
}
