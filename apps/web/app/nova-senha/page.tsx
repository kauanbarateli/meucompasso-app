import { lerProduto } from "@app/base/produto";
import { NovaSenha } from "../../telas/recuperacao.tsx";

export const metadata = { referrer: "no-referrer" };

export default function Pagina() {
  return <NovaSenha nome={lerProduto().nome} />;
}
