import { Recusa } from "@app/servidor/api";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { aceitePendente } from "../../../servidor/aceite.ts";
import { BaixarDadosDaConta } from "../../../telas/baixar-dados.tsx";
import "../../../telas/entrada.css";

export const metadata = { title: "Baixar meus dados" };

export default async function Pagina() {
  let pendente: Awaited<ReturnType<typeof aceitePendente>>;
  try {
    pendente = await aceitePendente((await headers()).get("cookie"));
  } catch (erro) {
    if (erro instanceof Recusa && erro.codigo === "conta_suspensa") redirect("/conta-suspensa");
    throw erro;
  }
  if (!pendente) redirect("/entrar");
  if (pendente.semConta) redirect("/aceite");
  if (!pendente.textos.length) redirect("/ajustes/baixar-dados");
  return (
    <main className="entrada">
      <BaixarDadosDaConta conta={pendente.conta} fuso={pendente.fuso} />
      <a href="/aceite">Voltar ao aceite</a>
    </main>
  );
}
