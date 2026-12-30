import { lerProduto } from "@app/base/produto";
import { ConfirmarEmail } from "../../telas/confirmar-email.tsx";

export const metadata = { referrer: "no-referrer" };
export default function Pagina() {
  return <ConfirmarEmail nome={lerProduto().nome} />;
}
