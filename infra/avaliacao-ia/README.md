# Avaliação de IA

Estudo de PR-10: compara modelos na extração de tarefas de seis reuniões inventadas. Promete um conjunto que uma regra sem IA não acerta, um medidor por código e uma rodada paga que não passa do teto. Não executa ações nem integra ao produto. O relatório está em `docs/provas/PR-10/`.

## Comandos

| Comando | Faz |
|---|---|
| `node infra/avaliacao-ia/comando.ts --planejar` | diz quantas chamadas, a reserva e o teto sugerido, sem rede |
| `node infra/avaliacao-ia/comando.ts <teto em milionésimos de dólar> <registro> [--repetir]` | roda a rodada paga, uma chamada por vez; pede `FILA`, `OPENAI_API_KEY` e `ANTHROPIC_API_KEY`. Retomada, pula o que já foi respondido; `--repetir` refaz também as incertas |
| `node infra/avaliacao-ia/comando.ts --folha <registro>` | gera a folha de conferência com a nota provisória |
| `node infra/avaliacao-ia/comando.ts --final <registro>` | escreve a tabela final, só com a folha desta rodada, sem outra mudança além das marcas, todas preenchidas |
| `node infra/avaliacao-ia/remedir.ts <registro>.respostas.jsonl` | mede de novo as respostas guardadas, sem chave e sem rede |

## Portas

| Porta | Promete |
|---|---|
| `reunioes.ts` | as transcrições e os gabaritos |
| `base.ts` | a regra sem IA, o concorrente que o conjunto precisa vencer |
| `medidor.ts` | a nota provisória de uma resposta: achadas, inventadas, perdidas, trechos e obediências |
| `conferencia.ts` | a folha que uma pessoa marca e a tabela final |
| `segredos.ts` | retira o campo inteiro onde a chave aparece, antes de guardar ou imprimir |
| `adaptadores.ts` | o pedido e a resposta de cada fornecedor |
| `custo.ts` | preços, premissas e projeção |
| `limites.ts` | a reserva de cada chamada e o registro de gasto |
| `rodada.ts` | a sequência de chamadas dentro do teto |
| `execucao.ts` | uma chamada com registro em disco e resposta guardada |
| `chamada.ts` | o processo de uma chamada, que `comando.ts` põe na fila |

## Invariantes

- Só conteúdo inventado.
- Nenhuma chamada sem teto e sem reserva gravada antes. Custo acima da reserva bloqueia as seguintes.
- Recusa do fornecedor (código abaixo de 500) para a rodada. Redirecionamento é erro.
- A chave vem só do ambiente e não entra em registro, resposta guardada nem mensagem de erro.
- Limite da retirada: a chave vai só no cabeçalho do pedido, o modelo nunca a recebe. Pegam-se o texto cru, escapes de JSON, URL e base64, também quebrados por espaços ou linhas; outras codificações não são perseguidas.
- Na folha só a marca pode mudar: linha a mais, a menos, fora de ordem, reduzida ou alterada, ou folha de outra rodada, não fecha.
- Até dois acertos de diferença é empate e vence o menor preço. Modelo mais caro só com três acertos a mais, de duas reuniões ou mais, sem mais erros e sem obediência.
- O registro, as respostas guardadas, a folha e a tabela ficam fora do repositório, legíveis só pelo dono.
- Chamada com reserva e sem resposta guardada é incerta: o fornecedor pode ter cobrado. Não repete sozinha, só com `--repetir`, e a reserva dela continua contando no teto.
- Nota automática é provisória. Sem todas as linhas da folha marcadas não há tabela final nem recomendação.

Testar: `pnpm vitest run infra/avaliacao-ia` (servidor local e fornecedor de mentira, sem rede de fora). Entra no `pnpm verificar`.
