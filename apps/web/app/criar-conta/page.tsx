import { lerProduto } from "@app/base/produto";
import { CascaDaEntrada } from "@app/conta/interface";
import { Bloco } from "@app/ui";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { textosAtuais } from "../../legal/textos.ts";
import { cadastroAberto, cadastroPausado } from "../../servidor/cadastro.ts";
import { CriarContaWeb } from "../../telas/casca-web.tsx";

/** O interruptor é lido a cada pedido, e não na compilação. */
export const dynamic = "force-dynamic";

export default async function Pagina() {
  const { nome } = lerProduto();
  if (cadastroPausado()) {
    return (
      <CascaDaEntrada nome={nome}>
        <Bloco titulo="Criação de contas pausada">
          <p>A criação de contas está temporariamente pausada. Tente novamente mais tarde.</p>
          <a href="/entrar">Voltar para entrar</a>
        </Bloco>
      </CascaDaEntrada>
    );
  }
  if (!cadastroAberto()) notFound();
  const numero = (await headers()).get("x-nonce") ?? undefined;
  return <CriarContaWeb nome={nome} textos={textosAtuais()} numero={numero} />;
}
