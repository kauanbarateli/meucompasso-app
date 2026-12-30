/** Com folga, um teste pode passar na segunda ou na terceira vez: diz quais, para alguém olhar. */
import type { Reporter, TestModule } from "vitest/node";

export default class Repetidos implements Reporter {
  onTestRunEnd(modulos: ReadonlyArray<TestModule>): void {
    const linhas = modulos.flatMap((modulo) =>
      [...modulo.children.allTests()].flatMap((teste) => {
        const dados = teste.diagnostic();
        if (!dados?.flaky) return [];
        return [`  ${modulo.relativeModuleId} > ${teste.fullName} (vez ${dados.retryCount + 1})`];
      }),
    );
    process.stdout.write(
      linhas.length
        ? `\nPassaram só na repetição (${linhas.length}):\n${linhas.join("\n")}\n`
        : "\nNenhum teste precisou de repetição.\n",
    );
  }
}
