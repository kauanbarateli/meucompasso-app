/** A página pública, como a rota /conheca e a raiz sem sessão a mostram. */
import { lerProduto } from "@app/base/produto";
import type { Metadata } from "next";
import { connection } from "next/server";
import { cadastroAberto } from "../../servidor/cadastro.ts";
import { MODULOS } from "../../servidor/montagem.ts";
import { Apresentacao } from "./apresentacao.tsx";
import "./conheca.css";
import { prepararConteudo, recursos } from "./conteudo.ts";

const modulos = MODULOS.map((modulo) => modulo.id);
const produto = lerProduto();
const { descricao } = prepararConteudo(modulos, recursos);

/**
 * Para busca e compartilhamento: só o que existe. A raiz e /conheca mostram a mesma página, e o
 * endereço que vale é o da raiz.
 */
export async function gerarMetadados(): Promise<Metadata> {
  // A origem é a do ambiente em que o serviço roda, e não a de quando ele foi compilado.
  await connection();
  const origem = process.env.APP_ORIGEM;
  return {
    title: produto.nome,
    description: descricao,
    openGraph: { title: produto.nome, description: descricao },
    ...(origem && { alternates: { canonical: new URL("/", origem).href } }),
  };
}

export function PaginaPublica() {
  // O interruptor é do ambiente em que o serviço roda: perguntado a cada pedido.
  const cadastro = cadastroAberto() ? "/criar-conta" : null;
  const conteudo = prepararConteudo(modulos, { ...recursos, cadastro });
  return <Apresentacao nome={produto.nome} frase={produto.frase} conteudo={conteudo} />;
}
