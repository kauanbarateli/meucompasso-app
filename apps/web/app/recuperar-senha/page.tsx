import { lerProduto } from "@app/base/produto";
import { RecuperarSenha } from "../../telas/recuperacao.tsx";

export const metadata = { referrer: "no-referrer" };

export default function Pagina() {
  return <RecuperarSenha nome={lerProduto().nome} />;
}
