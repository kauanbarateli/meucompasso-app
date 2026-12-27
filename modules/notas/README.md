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
- Um aparelho tem no máximo uma versão pendente por nota: o que se escreve depois grava nela.
- Versão de nota sai sem cascata do banco, e a saída entra no diário da cópia.
- Título, texto e nome de caderno não entram em recibo, diário, erro nem diagnóstico.
- Nenhuma nota aponta para caderno de outra conta. Só em Excluídas uma nota aponta para caderno excluído.
- A escolha de cadernos usa a ordem de criação, com identificador para desempatar, no serviço e no Mac; renomear não muda a ordem.

## Limite conhecido

Escolher entre as duas versões no instante em que a rede volta pode aceitar uma terceira edição que a pessoa ainda não viu. O texto que sai da nota fica recuperável por 30 dias.

## Testar

```sh
pnpm vitest run modules/notas                        # documento, editor e salvamento
pnpm vitest run apps/web/tests/notas.banco.test.ts   # API
pnpm vitest run apps/web/tests/versoes-de-nota.banco.test.ts   # duas versões
pnpm vitest run apps/mac/tests/notas-copia.banco.test.ts apps/mac/tests/notas-fila.test.ts   # cópia e fila do Mac
pnpm vitest run apps/mac/tests/versao-na-nota-aberta.test.tsx   # recusa pela fila com a nota aberta
```

A lista permite selecionar notas, arquivá-las ou movê-las em lote e desfazer pela organização existente; exclusão mostra a quantidade antes. Texto pendente impede organizar ou excluir a nota pelo lote. A organização exige a versão inteira vista, inclusive quando a mudança concorrente é em outro campo; a tela lista a recusa sem substituir o texto. Itens guardados na fila do Mac são informados como pendentes.

Enquanto a nota está aberta, fechar e reabrir o campo de link conserva o endereço em memória, sem gravá-lo na nota antes de aplicar.

O vínculo com projetos fica depois do editor; a origem da captura continua no topo. A margem da página acompanha Agenda em telas largas e estreitas, também na casca do Mac.

A porta de interface fornece a montagem da primeira nota com título e documento vazio.
