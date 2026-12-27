import { lerProduto } from "@app/base/produto";
import { Bloco } from "@app/ui";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { textosAtuais } from "../../legal/textos.ts";
import { cadastroAberto, cadastroPausado } from "../../servidor/cadastro.ts";
import { MODULOS } from "../../servidor/montagem.ts";
import { CriarContaWeb } from "../../telas/casca-web.tsx";
import { CascaDaEntrada } from "../../telas/entrada.tsx";
import { mostraFraseAmpla } from "../../telas/frase.ts";

/** O interruptor é lido a cada pedido, e não na compilação. */
export const dynamic = "force-dynamic";

export default async function Pagina() {
  const { nome, frase } = lerProduto();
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
  const ampla = mostraFraseAmpla(MODULOS.map((modulo) => modulo.id));
  const numero = (await headers()).get("x-nonce") ?? undefined;
  return (
    <CriarContaWeb
      nome={nome}
      frase={ampla ? frase : null}
      textos={textosAtuais()}
      numero={numero}
    />
  );
}
