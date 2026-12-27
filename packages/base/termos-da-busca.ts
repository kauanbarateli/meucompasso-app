/** Normalização e palavras comuns compartilhadas pelas fontes de perguntas. */
const IGNORADAS = new Set([
  "que",
  "qual",
  "quais",
  "sobre",
  "para",
  "com",
  "das",
  "dos",
  "minha",
  "meus",
  "minhas",
  "anotei",
]);

export const normalizarTextoDaBusca = (texto: string) =>
  texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

export const termosDaBusca = (texto: string) =>
  [...new Set(normalizarTextoDaBusca(texto).match(/[\p{L}\p{N}]{3,}/gu) ?? [])].filter(
    (palavra) => !IGNORADAS.has(palavra),
  );
