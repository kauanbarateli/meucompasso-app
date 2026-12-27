import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { consultarNaPagina } from "../../servidor/pagina.ts";
import { PainelIndisponivel, PainelWeb } from "../../telas/casca-web.tsx";
import { PaginaComConta } from "../../telas/cobertura.tsx";
import { ENDERECOS_REGISTRADOS } from "../../telas/enderecos.ts";
import { SECOES } from "../../telas/painel.ts";

/** A casca entrega o endereço já na primeira pintura da tela registrada. */
export default async function PaginaRegistrada(props: { params: Promise<{ destino: string[] }> }) {
  const enderecoInicial = `/${(await props.params).destino.join("/")}`;
  if (
    !ENDERECOS_REGISTRADOS.includes(enderecoInicial) &&
    !SECOES.some(({ endereco }) => endereco === enderecoInicial)
  )
    notFound();
  const pagina = await consultarNaPagina("tarefasDeHoje", (await headers()).get("cookie"));
  if (pagina.situacao === "sem_sessao") redirect("/entrar");
  if (pagina.situacao === "aceite_pendente") redirect("/aceite");
  if (pagina.situacao === "indisponivel") return <PainelIndisponivel />;
  const numero = (await headers()).get("x-nonce") ?? undefined;
  return (
    <PaginaComConta numero={numero}>
      <PainelWeb
        conta={pagina.conta}
        agora={pagina.agora}
        tarefasDeHoje={pagina.dados}
        minhaConta={pagina.minhaConta}
        enderecoInicial={enderecoInicial}
      />
    </PaginaComConta>
  );
}
