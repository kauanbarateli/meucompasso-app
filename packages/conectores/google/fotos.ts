/** Fotografias de teste, sem transporte de rede nem endereço público. */
export interface ContatoComFoto {
  nome: string | null;
  enderecos: readonly string[];
  padrao: boolean;
  tipo: string | null;
  imagem: Uint8Array | null;
}

export const ESCOPO_FOTOS_SIMULADO = "urn:app:simulador:fotos";

export const LIMITE_DE_FOTO = 256 * 1024;

/** Só aceita bytes com a assinatura do tipo declarado e devolve uma cópia independente. */
export function fotoConferida(tipo: string | null, imagem: Uint8Array | null): Uint8Array | null {
  if (!imagem || imagem.length === 0 || imagem.length > LIMITE_DE_FOTO) return null;
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  const jpeg = [255, 216, 255];
  const assinatura = tipo === "image/png" ? png : tipo === "image/jpeg" ? jpeg : null;
  return assinatura?.every((valor, indice) => imagem[indice] === valor) ? imagem.slice() : null;
}

/** A origem é escolhida antes da chamada; sem correspondência única não se associa foto. */
export function selecionarFoto(
  endereco: string | null,
  nome: string | null,
  contatos: readonly ContatoComFoto[],
): { tipo: "image/png" | "image/jpeg"; imagem: Uint8Array } | null {
  if (!endereco || !nome) return null;
  const coincidentes = contatos.filter((contato) => contato.enderecos.includes(endereco));
  if (coincidentes.length !== 1) return null;
  const contato = coincidentes[0];
  const normalizarNome = (valor: string | null) =>
    valor?.normalize("NFC").trim().toLowerCase() ?? "";
  if (
    !contato?.nome ||
    !normalizarNome(contato.nome) ||
    contato.enderecos.filter((item) => item === endereco).length !== 1 ||
    contatos.filter((outro) => normalizarNome(outro.nome) === normalizarNome(contato.nome))
      .length !== 1
  )
    return null;
  if (contato.padrao || (contato.tipo !== "image/png" && contato.tipo !== "image/jpeg"))
    return null;
  const imagem = fotoConferida(contato.tipo, contato.imagem);
  return imagem ? { tipo: contato.tipo, imagem } : null;
}

/** Os dados sintéticos de cada origem não são compartilhados entre contas. */
export function criarFotosSimuladas(contatos: ReadonlyMap<string, readonly ContatoComFoto[]>) {
  return async (
    origem: string,
    endereco: string | null,
    nome: string | null,
    sinal: AbortSignal,
  ) => {
    sinal.throwIfAborted();
    return selecionarFoto(endereco, nome, contatos.get(origem) ?? []);
  };
}
