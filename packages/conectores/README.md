# `@app/conectores`

A conversa com os serviços de fora. Cada conector tem o seu simulador, e não conhece o produto.

| Porta | Contém |
|---|---|
| `email.ts` | mensagens de e-mail, o que um provedor de envio responde e a caixa local em memória, sem rede |
| `simulador-email.ts` | provedor de envio sintético: fora do ar, lento, limite, endereço inexistente e resposta perdida |
| `operacao.ts` | o que um conector entrega para a operação externa confirmada: executar uma vez e conferir |
| `ia.ts` | transporte de inteligência artificial, com reserva máxima e chamada única |
| `simulador-ia.ts` | resposta sintética, demora, recusa e registro do que o teste enviou |
| `simulador.ts` | o provedor de faz de conta, com roteiro de falhas |
| `clickup/tarefas.ts` | leitura de espaços, pastas, listas e páginas de tarefas pelo transporte recebido |
| `clickup/avisos.ts` | verificação de assinatura sobre bytes e validação da pista sintética |
| `clickup/simulador-de-avisos.ts` | canais sintéticos, suspensão e recriação sem rede |
| `clickup/simulador.ts` | contas, páginas, revogação e limite de pedidos em memória, sem rede |
| `autorizacao.ts` | o que um conector entrega para uma conta ser conectada: endereço, troca com PKCE, renovação e revogação |
| `simulador-autorizacao.ts` | provedor sintético de autorização: concessão parcial, recusa, revogação, demora, resposta perdida e troca de identidade |
| `exclusoes.ts` | o registro, fora do banco, do que não pode voltar numa restauração: só identificadores |
| `simulador-exclusoes.ts` | registro em memória, que pode falhar quando o teste manda |
| `armazenamento.ts` | porta e adaptadores de armazenamento privado, com limites e assinaturas S3 |
| `simulador-armazenamento.ts` | origem S3 sintética, com relógio e condição de sobrescrita configuráveis |
| `google/autorizacao.ts` | consentimento, troca, renovação e confirmação de revogação por transporte recebido como parâmetro |
| `google/calendarios.ts` | leitura paginada de calendários por transporte recebido como parâmetro |
| `google/eventos.ts` | leitura paginada de eventos e cursor por calendário |
| `google/simulador.ts` | consentimento sintético, calendários e eventos pelas permissões realmente concedidas |

## O que um conector promete

- **`executar` chama a origem uma vez.** Sem nova tentativa por conta própria, nem da biblioteca que ele usar. Quem decide repetir é a pessoa.
- **Só afirma o que sabe.** `versao_mudou`, `sem_permissao` e `limite_de_uso` querem dizer que nada foi gravado. Na dúvida, ele lança.
- **Não sobrescreve o que a pessoa não viu.** Com `versaoObservada`, a origem que mudou responde `versao_mudou` e diz o que há nos campos pedidos. Origem sem escrita condicional: o conector lê antes de escrever, e o limite disso fica no ticket dele.
- **`conferir` só lê.**
- **A chave é de um pedido só.** `conferir` reconhece o que foi gravado por ela, dentro da conta conectada: efeito de outra conta ou de outra revisão não é prova. Provedor com proteção contra pedido repetido recebe a chave.
- **`gravaAteMs`** é o tempo, depois que uma chamada sem resposta acaba, em que a origem ainda pode gravar. No envio, o serviço soma a ele o prazo de início e o tempo da chamada e grava o resultado na linha; antes disso, "nada mudou" não é prova. Nulo quando não há limite, como no envio de e-mail: aí a ausência nunca prova, e a operação acaba a conferir à mão.

## Bateria

Todo conector passa em `tests/bateria.ts`: quem o escreve entrega uma `Bancada`, que liga o conector a uma origem falsa capaz de contar chamadas e gravações e de falhar quando o teste manda. O simulador é o primeiro.

A origem falsa tem relógio próprio. Em `grava_tarde` ela grava o mais tarde que o provedor de verdade poderia, e a bateria mede esse instante contra o `gravaAteMs` declarado. O número do provedor de verdade é da bancada: a bateria pega quem declara menos do que a própria origem falsa faz, não adivinha o que o provedor faz. `tests/reprovados.test.ts` guarda conectores errados de propósito, que ela tem de reprovar.

```sh
pnpm vitest run packages/conectores
```

## Simulador

Não reconhece pedido repetido: duas chamadas, duas gravações. É assim que um teste percebe o reenvio. Cada conta conectada tem os seus objetos, e a conferência de uma não vê a gravação de outra.

`programar` recebe o que as próximas escritas fazem: responder, recusar por permissão, por limite de uso ou por versão, gravar sem responder, não gravar nem responder, gravar tarde (`gravarAtrasadas`) ou esperar uma promessa antes de gravar. `programarConferencia` faz a conferência não saber, falhar ou demorar.

O simulador S3 aceita um prazo de retenção sintético: enquanto vigente, recusa remoção e sobrescrita mesmo com a credencial de limpeza. A identidade da cópia não recebe acesso de remoção.

O armazenamento usa `aws4fetch` 1.0.20 (MIT) para assinar pedidos. O simulador confere assinatura, prazo, método e tamanho; por padrão também aplica a condição de não sobrescrever, mas pode ignorá-la para provar a cópia de bytes conferidos. Ele não comprova interoperabilidade com um provedor real.

O adaptador ClickUp não reenvia pedidos: retorna limite ou revogação e deixa a retomada ao chamador. A leitura de cada página confirma a atribuição e o prazo de tarefas fechadas; erro não repete conteúdo do provedor. A interoperabilidade com o serviço real ainda não foi medida. Testar: `pnpm vitest run packages/conectores/tests/clickup.test.ts`.
