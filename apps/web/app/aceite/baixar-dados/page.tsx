import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { aceitePendente } from "../../../servidor/aceite.ts";
import { BaixarDadosDaConta } from "../../../telas/baixar-dados.tsx";
import "../../../telas/entrada.css";

export const metadata = { title: "Baixar meus dados" };

export default async function Pagina() {
  const pendente = await aceitePendente((await headers()).get("cookie"));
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
