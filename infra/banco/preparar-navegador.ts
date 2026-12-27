/**
 * A preparação das suítes com banco, para o `globalSetup` do Playwright: o endereço da base
 * recém-migrada vai para os testes pelo ambiente.
 */
import type { TestProject } from "vitest/node";
import preparar from "./preparar-testes.ts";

export default function prepararNavegador() {
  return preparar({
    provide: (_chave: string, banco: unknown) => {
      process.env.BANCO_DO_NAVEGADOR = JSON.stringify(banco);
    },
  } as unknown as TestProject);
}
