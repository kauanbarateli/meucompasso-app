/** Fronteiras da troca do app, parte 2 de 4. Cada parte num arquivo, para rodarem ao mesmo tempo. */
// @vitest-environment node
import { fronteirasDaTroca, travas } from "./instalacao-de-mentira.ts";

travas(() => fronteirasDaTroca(2));
