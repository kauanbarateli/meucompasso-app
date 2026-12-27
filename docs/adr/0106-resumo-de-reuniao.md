# 0106 · Derivados de transcrições de reuniões

## Contexto

Uma transcrição recebida pode ganhar conteúdos derivados. A revisão e a retirada da origem precisam alcançar todos eles, sem depender de cada consumidor conhecer os demais. A fila existente `reunioes/transcricao` continua reservada ao preparo da transcrição.

## Decisão

Reuniões mantém um registro de derivados, com titular, identificador da transcrição, revisão de origem, tipo e conteúdo. O resumo é o primeiro tipo. A chave estrangeira elimina o conteúdo quando a transcrição é excluída. O estado do resumo é separado do conteúdo, para que a interface possa informar que ele está desatualizado sem conservar o texto anterior.

A porta `apagarDerivadosDaTranscricao` apaga todos os tipos e marca o estado do resumo como desatualizado, na transação que recebe a nova revisão. TB03-01 e TB03-02 usarão essa porta ao implementar republicação e retirada; não há republicação nem retirada nova neste ADR. A operação atua somente sobre o titular da transação e segue a trava do contador de mudanças.

A cópia de dados inclui os conteúdos derivados, que também são eliminados com a conta. O registro e o diagnóstico não recebem textos ou resumos.

## Consequências

Novos tipos entram no mesmo registro e participam da invalidação comum. O armazenamento e a recuperação precisam incluir as duas tabelas; testes de isolamento e de exclusão exercitam o vínculo entre titular, transcrição e derivado.

## Geração e custo

A montagem liga a leitura do Drive à autorização do Assistente; a prévia exige a capacidade de ler a IA e a geração exige também a capacidade de alterá-la e ler o Drive; a prévia calcula o teto localmente depois de conferir a fonte e não chama o fornecedor. O pedido confirma revisão e custo previsto. O trabalho usa a fila do Assistente, com um marcador persistente de tomada, sem assumir a fila `reunioes/transcricao`. Uma segunda execução não inicia outra chamada depois da tomada; diante de uma interrupção incerta, não se reenvia automaticamente. O valor reservado é conferido de novo antes do transporte e não pode exceder o valor mostrado.

A fala segue em partes como dados em campo próprio. Somente o simulador de dados sintéticos está configurado fora de produção; produção fica sem fornecedor. A gravação reconfere a autorização, a revisão, o pedido e as referências às falas atuais. Uma invalidação concorrente impede que a resposta antiga volte a ser gravada. O fornecedor não recebe áudio, nem uma ordem extraída da fala. As provas e os exemplos usam dados sintéticos; custo por reunião e qualidade do conjunto PR-10 não foram medidos.

A relação entre Reuniões e Assistente consta no mapa: o pedido agenda somente `resumo_reuniao` no Assistente. Na transação anterior ao envio, o trabalho confere novamente os dois módulos, o pedido e a revisão sob a trava do contador. A reativação recupera estados interrompidos sem depender da permanência do trabalho antigo na fila; uma falha definitiva libera o pedido para nova tentativa. A confirmação do resultado ocorre na transação curta que confere a posse e conclui o trabalho.

A regeneração conserva o resumo da mesma revisão até gravar o substituto. Se a gravação falha após a resposta do fornecedor, o mesmo trabalho tenta novamente sem chamar a IA outra vez. A leitura de estado não carrega a transcrição inteira; a estimativa de custo é solicitada separadamente e a tela deixa de consultar periodicamente ao chegar ao estado pronto.
