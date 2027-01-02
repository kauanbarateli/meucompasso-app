/** A página pública, como a rota /conheca e a raiz sem sessão a mostram. */
import { lerProduto } from "@app/base/produto";
import type { Metadata } from "next";
import { connection } from "next/server";
import { cadastroAberto } from "../../servidor/cadastro.ts";
import { MODULOS } from "../../servidor/montagem.ts";
import { Apresentacao } from "./apresentacao.tsx";
import compartilhar from "./compartilhar.png";
import "./conheca.css";
import { prepararConteudo, recursos } from "./conteudo.ts";

const modulos = MODULOS.map((modulo) => modulo.id);
const produto = lerProduto();
const { descricao, panorama } = prepararConteudo(modulos, recursos);

/**
 * Para busca e compartilhamento: só o que existe. A raiz e /conheca mostram a mesma página, e o
 * endereço que vale é o da raiz.
 */
export async function gerarMetadados(): Promise<Metadata> {
  // A origem é a do ambiente em que o serviço roda, e não a de quando ele foi compilado.
  await connection();
  const origem = process.env.APP_ORIGEM;
  const title = `${produto.nome} · Organização pessoal`;
  const description = `${descricao} Conheça o ${produto.nome}.`;
  const imagens = panorama
    ? [
        {
          url: origem ? new URL(compartilhar.src, origem).href : compartilhar.src,
          width: compartilhar.width,
          height: compartilhar.height,
          alt: `${produto.nome} e o Painel com dados fictícios`,
        },
      ]
    : [];
  return {
    title,
    description,
    openGraph: {
      title,
      description,
      siteName: produto.nome,
      locale: "pt_BR",
      type: "website",
      images: imagens,
    },
    twitter: { card: "summary_large_image", title, description, images: imagens },
    ...(origem && { alternates: { canonical: new URL("/", origem).href } }),
  };
}

export function PaginaPublica() {
  // O interruptor é do ambiente em que o serviço roda: perguntado a cada pedido.
  const cadastro = cadastroAberto() ? "/criar-conta" : null;
  const conteudo = prepararConteudo(modulos, { ...recursos, cadastro });
  return (
    <Apresentacao
      nome={produto.nome}
      frase={produto.frase}
      assinatura={produto.marca.assinatura}
      conteudo={conteudo}
    />
  );
}
