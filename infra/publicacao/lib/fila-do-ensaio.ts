/**
 * O programa que o ensaio põe em `PUBLICACAO_FILA`. Recebe `<rótulo> -- <comando>`.
 *
 * O ensaio publica a mesma versão várias vezes na mesma máquina. A verificação inteira roda uma
 * vez por commit: passou, fica anotado, e as publicações seguintes a reaproveitam. A que falha
 * não é anotada. A publicação de verdade não passa por aqui.
 */
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const aspas = (texto: string) => `'${texto.replaceAll("'", `'\\''`)}'`;

export function filaDoEnsaio(pasta: string, deFora = ""): string {
  const feitas = join(pasta, "verificadas");
  mkdirSync(feitas, { recursive: true });
  const programa = join(pasta, "fila-do-ensaio");
  const roteiro = `#!/bin/sh
feita=
if [ "$1" = "publicação: verificar" ]; then
  versao=$(git rev-parse HEAD) || exit 1
  feita=${aspas(feitas)}/$versao
  if [ -e "$feita" ]; then
    echo "verificação: esta versão já passou neste ensaio"
    exit 0
  fi
fi
${deFora ? `${aspas(deFora)} "$@"` : `shift 2\n"$@"`}
saida=$?
if [ "$saida" -eq 0 ] && [ -n "$feita" ]; then : > "$feita"; fi
exit "$saida"
`;
  // Trocado de uma vez: outra publicação pode estar lendo o anterior.
  writeFileSync(`${programa}.${process.pid}`, roteiro, { mode: 0o700 });
  renameSync(`${programa}.${process.pid}`, programa);
  return programa;
}
