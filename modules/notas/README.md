# `@app/notas`

Cadernos, notas e o documento de uma nota. Decisões em [ADR 0059](../../docs/adr/0059-cadernos-e-notas.md) e [ADR 0093](../../docs/adr/0093-duas-versoes-de-uma-nota.md).

## Portas

| Porta | Contém |
|---|---|
| `dominio.ts` | o formato do documento, os limites, a conferência e o texto corrido |
| `contrato.ts` | formato dos comandos e das consultas, códigos de recusa e o limite de corpo da nota |
| `servidor.ts` | comandos, consultas, Excluídas, cópia dos dados e `lerTitulosDeNotas` |
| `interface.tsx` | `TelaNotas`; o editor e o salvamento ficam atrás dela |
| `local.ts` | leitura sobre a cópia do Mac, o que está por sair e o que ficou preso |

## Invariantes

- O documento só entra pela lista do que pode, e é conferido de novo ao ler.
- Versão antiga nunca grava por cima do texto.
- O texto recusado só sai do aparelho depois do recibo do segundo comando, que o guarda à parte.
- Título, texto e nome de caderno não entram em recibo, diário, erro nem diagnóstico.
- Nenhuma nota aponta para caderno de outra conta. Só em Excluídas uma nota aponta para caderno excluído.

## Testar

```sh
pnpm vitest run modules/notas                        # documento, editor e salvamento
pnpm vitest run apps/web/tests/notas.banco.test.ts   # API
pnpm vitest run apps/web/tests/versoes-de-nota.banco.test.ts   # duas versões
pnpm vitest run apps/mac/tests/notas-copia.banco.test.ts apps/mac/tests/notas-fila.test.ts   # cópia e fila do Mac
```
