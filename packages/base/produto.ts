import dados from "../../produto.json" with { type: "json" };

export interface Produto {
  nome: string;
  nomeCurto: string;
  frase: string;
  marca: { icone: string | null; assinatura: string | null };
}

/** Única porta para o nome que a pessoa vê. Trocar o nome é editar produto.json. */
export function lerProduto(): Produto {
  return {
    nome: dados.name,
    nomeCurto: dados.short_name,
    frase: dados.tagline,
    marca: { icone: dados.brand.icon, assinatura: dados.brand.wordmark ?? null },
  };
}
