/** Toda versão publicada continua no seu endereço. */
import { lerProduto } from "@app/base/produto";
import { notFound } from "next/navigation";
import { versaoAtual, versaoDe } from "../../../legal/textos.ts";
import { PaginaDeTexto } from "../../../telas/legal/pagina-de-texto.tsx";

export const metadata = { title: `${versaoAtual("termos").titulo} · ${lerProduto().nome}` };

export const dynamic = "force-dynamic";

export default async function Pagina({ params }: { params: Promise<{ versao: string }> }) {
  const versao = versaoDe("termos", (await params).versao);
  if (!versao) notFound();
  return <PaginaDeTexto versao={versao} />;
}
