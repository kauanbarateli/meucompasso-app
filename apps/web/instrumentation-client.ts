/** Roda no navegador antes do resto da página. */
import { config } from "zod/v4/core";

// Sem gerar código: a política de conteúdo não libera `eval`, e o Zod o tenta só para saber se
// pode, o que deixava uma violação em cada página.
config({ jitless: true });
