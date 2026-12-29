import { lerProduto } from "@app/base/produto";
import { PaginaDeContato } from "../../telas/legal/pagina-de-texto.tsx";

export const metadata = { title: `Contato · ${lerProduto().nome}` };

export const dynamic = "force-dynamic";

export default function Pagina() {
  return <PaginaDeContato />;
}
