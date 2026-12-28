import { lerProduto } from "@app/base/produto";
import { RecuperarSenhaWeb } from "../../telas/recuperacao.tsx";

export const metadata = { referrer: "no-referrer" };

export default function Pagina() {
  return <RecuperarSenhaWeb nome={lerProduto().nome} />;
}
