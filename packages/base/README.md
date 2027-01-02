# `@app/base`

O que é comum e não conhece o produto. Nenhuma função lê o relógio do sistema ou assume um fuso: os dois entram por parâmetro.

| Porta                | Promete                                                                     |
| -------------------- | --------------------------------------------------------------------------- |
| `tempo.ts`           | dia civil, instante e fuso como tipos diferentes; conversões no fuso pedido; o fuso em linguagem de gente ("Manaus (GMT−4)"), com o Brasil primeiro nas listas; só anos de 0001 a 9999, e conta que sai da faixa é erro |
| `relogio.ts`         | formato do relógio injetável e um relógio controlado para testes            |
| `dinheiro.ts`        | centavos inteiros, leitura e escrita em reais, divisão em parcelas          |
| `identificadores.ts` | o tipo `Id` e sua validação                                                 |
| `gerador-de-ids.ts`  | UUID versão 7 a partir do relógio e dos bytes que receber                   |
| `padroes-de-senha.ts` | detecta senha composta só de sequência ou repetição                        |
| `erros.ts`           | erro de regra com código estável                                            |
| `recibo.ts`          | a frase de cada recusa do recibo, a mesma no serviço e no aparelho          |
| `produto.ts`         | nome, nome curto, frase e marca lidos de `produto.json`                     |

`cidades-do-brasil.json` liga fuso a nome de cidade só para mostrar na tela: nenhum cálculo sai dele, e por isso cabe aqui apesar da regra que proíbe fuso fixo no código.

`lib/` é interno. Testar: `pnpm vitest run packages/base`.

A porta `politica-da-copia` calcula os limiares de atraso e de reserva sem ler o relógio.

A porta `termos-da-busca` normaliza e filtra palavras comuns para as fontes de perguntas.
