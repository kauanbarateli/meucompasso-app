import { config } from "zod/v4/core";
import { paginaTemNonce } from "./nonce-da-pagina.ts";

// O Zod testa se pode executar código gerado ao criar esquemas. A página do Cofre
// usa os mesmos esquemas sem essa sondagem, antes de o Next carregar os componentes da página.
if (paginaTemNonce()) {
  config({ jitless: true });
}
