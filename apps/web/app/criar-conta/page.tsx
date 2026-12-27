import { lerProduto } from "@app/base/produto";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { textosAtuais } from "../../legal/textos.ts";
import { cadastroAberto } from "../../servidor/cadastro.ts";
import { MODULOS } from "../../servidor/montagem.ts";
import { CriarContaWeb } from "../../telas/casca-web.tsx";
import { mostraFraseAmpla } from "../../telas/frase.ts";

/** O interruptor é lido a cada pedido, e não na compilação. */
export const dynamic = "force-dynamic";

export default async function Pagina() {
  if (!cadastroAberto()) notFound();
  const { nome, frase } = lerProduto();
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
