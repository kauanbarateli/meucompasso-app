import { lerProduto } from "@app/base/produto";
import { Bloco, Botao } from "@app/ui";
import { CascaDaEntrada } from "../../telas/entrada.tsx";

export const metadata = { referrer: "no-referrer" };

export default async function Pagina({
  searchParams,
}: {
  searchParams: Promise<{ codigo?: string }>;
}) {
  const { codigo = "" } = await searchParams;
  const destino = `/api/cancelar-avisos?${new URLSearchParams({ codigo })}`;
  return (
    <CascaDaEntrada nome={lerProduto().nome}>
      <Bloco titulo="Cancelar avisos por e-mail">
        <p>Desligue os avisos de contas a pagar por e-mail. Eles continuam na central.</p>
        <form action={destino} method="post">
          <input type="hidden" name="List-Unsubscribe" value="One-Click" />
          <Botao type="submit" variante="horizonte">
            Desligar avisos por e-mail
          </Botao>
        </form>
      </Bloco>
    </CascaDaEntrada>
  );
}
