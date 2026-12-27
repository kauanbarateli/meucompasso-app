import { lerProduto } from "@app/base/produto";
import { cadastroAberto } from "../../servidor/cadastro.ts";
import { MODULOS } from "../../servidor/montagem.ts";
import { EntradaWeb } from "../../telas/casca-web.tsx";
import { mostraFraseAmpla } from "../../telas/frase.ts";

/** O interruptor do cadastro é lido a cada pedido, e não na compilação. */
export const dynamic = "force-dynamic";

export default function Pagina() {
  const { nome, frase } = lerProduto();
  const ampla = mostraFraseAmpla(MODULOS.map((modulo) => modulo.id));
  return <EntradaWeb nome={nome} frase={ampla ? frase : null} criarConta={cadastroAberto()} />;
}
