import { lerProduto } from "@app/base/produto";
import { versaoAtual } from "../../legal/textos.ts";
import { PaginaDeTexto } from "../../telas/legal/pagina-de-texto.tsx";

export const metadata = { title: `${versaoAtual("privacidade").titulo} · ${lerProduto().nome}` };

/** Responsável e contato são do ambiente: lidos a cada pedido, e não na compilação. */
export const dynamic = "force-dynamic";

export default function Pagina() {
  return <PaginaDeTexto versao={versaoAtual("privacidade")} />;
}
