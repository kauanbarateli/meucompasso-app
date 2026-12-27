export const PROFUNDIDADE_MAXIMA = 16;
export const ITENS_POR_PASTA = 500;

export interface EntradaDaArvore {
  id: string;
  parent_id: string | null;
  name: string;
  kind: "folder" | "file";
  trash_id: string | null;
}

type RecusaDeDestino =
  "ciclo" | "destino_invalido" | "profundidade" | "pasta_cheia" | "nome_repetido";

function descendentes(arvore: readonly EntradaDaArvore[], raiz: string) {
  const filhos = new Map<string, EntradaDaArvore[]>();
  for (const item of arvore) {
    if (item.parent_id === null) continue;
    const lista = filhos.get(item.parent_id) ?? [];
    lista.push(item);
    filhos.set(item.parent_id, lista);
  }
  const resultado = [{ id: raiz, distancia: 0 }];
  for (const { id, distancia } of resultado) {
    for (const filho of filhos.get(id) ?? []) {
      resultado.push({ id: filho.id, distancia: distancia + 1 });
    }
  }
  return resultado;
}

function chaveDoNome(nome: string) {
  return nome.normalize("NFC").trim().toLowerCase();
}

export function verificarDestino(
  arvore: readonly EntradaDaArvore[],
  entrada: EntradaDaArvore,
): RecusaDeDestino | null {
  const porId = new Map(arvore.map((item) => [item.id, item]));
  let pai = entrada.parent_id;
  let profundidade = 1;
  while (pai !== null) {
    if (pai === entrada.id) return "ciclo";
    const pasta = porId.get(pai);
    if (pasta?.kind !== "folder" || pasta.trash_id !== null) return "destino_invalido";
    pai = pasta.parent_id;
    profundidade++;
  }
  if (
    descendentes(arvore, entrada.id).some(
      ({ distancia }) => profundidade + distancia > PROFUNDIDADE_MAXIMA,
    )
  ) {
    return "profundidade";
  }
  const vizinhos = arvore.filter(
    (item) =>
      item.id !== entrada.id && item.parent_id === entrada.parent_id && item.trash_id === null,
  );
  if (vizinhos.some((item) => chaveDoNome(item.name) === chaveDoNome(entrada.name)))
    return "nome_repetido";
  return vizinhos.length >= ITENS_POR_PASTA ? "pasta_cheia" : null;
}

export function itensParaExcluir(arvore: readonly EntradaDaArvore[], raiz: string): string[] {
  const ativos = arvore.filter((item) => item.trash_id === null);
  if (!ativos.some((item) => item.id === raiz)) return [];
  return descendentes(ativos, raiz).map(({ id }) => id);
}

export function itensParaRestaurar(arvore: readonly EntradaDaArvore[], raiz: string): string[] {
  const porId = new Map(arvore.map((item) => [item.id, item]));
  const entrada = porId.get(raiz);
  if (!entrada?.trash_id) return [];
  const mesmoGesto = arvore.filter((item) => item.trash_id === entrada.trash_id);
  const ancestrais: string[] = [];
  let pai = entrada.parent_id;
  while (pai !== null) {
    const pasta = porId.get(pai);
    if (!pasta?.trash_id) break;
    ancestrais.push(pai);
    pai = pasta.parent_id;
  }
  return [...ancestrais.reverse(), ...descendentes(mesmoGesto, raiz).map(({ id }) => id)];
}

export function somarUso(arquivos: Iterable<{ stored_size: number; trash_id: string | null }>) {
  let total_bytes = 0;
  let trash_bytes = 0;
  for (const { stored_size, trash_id } of arquivos) {
    total_bytes += stored_size;
    if (trash_id !== null) trash_bytes += stored_size;
  }
  return { total_bytes, trash_bytes };
}

/** Campos sugeridos para resposta; conta desconhecida nunca é adivinhada a partir do rótulo. */
export function prepararResposta(
  mensagem: {
    conversa: string;
    messageId: string;
    referencias: readonly string[];
    replyTo: readonly string[];
    from: string;
    to: readonly string[];
    cc: readonly string[];
  },
  conta: string | null,
  todos: boolean,
) {
  const propria = conta?.trim().toLowerCase() ?? null;
  const vistos = new Set(propria ? [propria] : []);
  const unicos = (lista: readonly string[]) =>
    lista.filter((item) => {
      const chave = item.trim().toLowerCase();
      if (!chave || vistos.has(chave)) return false;
      vistos.add(chave);
      return true;
    });
  const propriaMensagem = propria !== null && mensagem.from.trim().toLowerCase() === propria;
  const para = unicos(
    propriaMensagem ? mensagem.to : mensagem.replyTo.length ? mensagem.replyTo : [mensagem.from],
  );
  const cc = todos ? unicos([...mensagem.to, ...mensagem.cc]) : [];
  return {
    para,
    cc,
    conversa: mensagem.conversa,
    referencia: mensagem.messageId,
    referencias: [...mensagem.referencias],
  };
}
