import { lerProduto } from "@app/base/produto";
import { cadastroAberto } from "../../servidor/cadastro.ts";
import { destinoDaVolta } from "../../servidor/volta.ts";
import { EntradaWeb } from "../../telas/casca-web.tsx";

/** O interruptor do cadastro é lido a cada pedido, e não na compilação. */
export const dynamic = "force-dynamic";

export default async function Pagina({
  searchParams,
}: {
  searchParams?: Promise<{ volta?: string | string[] }>;
} = {}) {
  const { nome } = lerProduto();
  // O endereço traz só o nome: quem diz para onde ele leva é o serviço.
  const depois = destinoDaVolta((await searchParams)?.volta);
  return <EntradaWeb nome={nome} criarConta={cadastroAberto()} {...(depois && { depois })} />;
}
