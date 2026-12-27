import { lerProduto } from "@app/base/produto";
import { cadastroAberto } from "../../servidor/cadastro.ts";
import { MODULOS } from "../../servidor/montagem.ts";
import { destinoDaVolta } from "../../servidor/volta.ts";
import { EntradaWeb } from "../../telas/casca-web.tsx";
import { mostraFraseAmpla } from "../../telas/frase.ts";

/** O interruptor do cadastro é lido a cada pedido, e não na compilação. */
export const dynamic = "force-dynamic";

export default async function Pagina({
  searchParams,
}: {
  searchParams?: Promise<{ volta?: string | string[] }>;
} = {}) {
  const { nome, frase } = lerProduto();
  const ampla = mostraFraseAmpla(MODULOS.map((modulo) => modulo.id));
  // O endereço traz só o nome: quem diz para onde ele leva é o serviço.
  const depois = destinoDaVolta((await searchParams)?.volta);
  return (
    <EntradaWeb
      nome={nome}
      frase={ampla ? frase : null}
      criarConta={cadastroAberto()}
      {...(depois && { depois })}
    />
  );
}
