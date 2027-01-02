import { lerProduto } from "@app/base/produto";
import { textosAtuais } from "../../legal/textos.ts";
import { RecuperarContaPendente } from "../../telas/recuperar-conta-pendente.tsx";

export const metadata = { referrer: "no-referrer" };
export default function Pagina() {
  return <RecuperarContaPendente nome={lerProduto().nome} textos={textosAtuais()} />;
}
