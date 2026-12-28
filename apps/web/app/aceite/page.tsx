import { lerProduto } from "@app/base/produto";
import { Recusa } from "@app/servidor/api";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { aceitePendente, destinoDeVolta } from "../../servidor/aceite.ts";
import { comVolta, destinoDaVolta, nomeDaVolta } from "../../servidor/volta.ts";
import { Aceite } from "../../telas/aceite.tsx";

export const metadata = { title: `Antes de continuar · ${lerProduto().nome}` };

export default async function Pagina({
  searchParams,
}: {
  searchParams?: Promise<{ erro?: string; voltar?: string; volta?: string }>;
} = {}) {
  let pendente: Awaited<ReturnType<typeof aceitePendente>>;
  try {
    pendente = await aceitePendente((await headers()).get("cookie"));
  } catch (erro) {
    if (erro instanceof Recusa && erro.codigo === "conta_suspensa") redirect("/conta-suspensa");
    throw erro;
  }
  const { erro, voltar: pedido, volta: pedida } = (await searchParams) ?? {};
  const volta = nomeDaVolta(pedida);
  if (!pendente) redirect(comVolta("/entrar", volta));
  const voltar = destinoDeVolta(pedido);
  if (!pendente.textos.length) redirect(voltar ?? destinoDaVolta(volta) ?? "/");
  return <Aceite {...pendente} erro={erro} voltar={voltar} volta={volta} />;
}
