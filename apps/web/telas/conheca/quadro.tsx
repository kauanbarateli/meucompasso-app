"use client";

import { useEffect, useState } from "react";

/** Uma imagem do produto, com um recorte por largura e por tema. */
type Arquivo = { src: string; width: number; height: number };
type Temas = { claro: Arquivo; grafite: Arquivo };
export type Recorte = { largo: Temas; estreito: Temas };

const ESTREITO = "(max-width: 600px)";
const ESCURO = "(prefers-color-scheme: dark)";

/** Os pontos em que aparece: a metade dos do arquivo. */
const medidas = ({ width, height }: Arquivo) => ({
  width: width && width / 2,
  height: height && height / 2,
});

/** Um desenho vazio do mesmo tamanho: o lugar fica guardado e nada se mexe quando a imagem chega. */
function vazio(arquivo: Arquivo) {
  const { width, height } = medidas(arquivo);
  return `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}'/%3E`;
}

export function Imagem({
  de,
  alt,
  abertura,
  espera,
}: {
  de: Recorte;
  alt: string;
  abertura?: boolean | undefined;
  espera?: boolean | undefined;
}) {
  // Uma escolha explícita da conta pode ser diferente do tema do aparelho.
  const [tema, escolher] = useState<string>();
  useEffect(() => {
    escolher(document.documentElement.dataset.mcTheme);
  }, []);
  const fixo = tema === "claro" || tema === "grafite" ? tema : null;
  const estreito = de.estreito[fixo ?? "claro"];
  const largo = de.largo[fixo ?? "claro"];
  const endereco = (arquivo: Arquivo) => (espera ? vazio(arquivo) : arquivo.src);
  return (
    <picture data-espera={espera || undefined}>
      {!fixo && (
        <source
          media={`${ESTREITO} and ${ESCURO}`}
          srcSet={endereco(de.estreito.grafite)}
          {...medidas(de.estreito.grafite)}
        />
      )}
      <source media={ESTREITO} srcSet={endereco(estreito)} {...medidas(estreito)} />
      {!fixo && (
        <source media={ESCURO} srcSet={endereco(de.largo.grafite)} {...medidas(de.largo.grafite)} />
      )}
      <img
        src={endereco(largo)}
        alt={alt}
        {...medidas(largo)}
        {...(abertura && { fetchPriority: "high" as const })}
        // Só a que espera a vez é preguiçosa; o que está na primeira tela vem com a página.
        {...(espera !== undefined && { loading: "lazy" as const })}
      />
    </picture>
  );
}
