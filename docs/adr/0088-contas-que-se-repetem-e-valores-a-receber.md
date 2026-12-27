# Contas que se repetem: a regra gera contas comuns, pela fila

**Proposta.** A repetição é uma regra em tabela própria. Cada ocorrência é uma conta como as outras, com identificador calculado da regra e do período (mês, ano ou semana): gerar duas vezes não duplica, e excluir uma não a traz de volta.

Cada data parte da regra, que guarda o dia original: 31 vira 30 em abril, 28 ou 29 em fevereiro, e volta ao 31. Semana, mês e ano usam a conta de dias que já existia; a repetição da Agenda pula o mês sem o dia, e por isso não serve a contas.

Quem gera é o trabalho do próprio módulo, que acompanha a mudança da regra e chama comandos pelo caminho de todos. Assim cada ocorrência entra no registro de mudanças e pede o seu aviso. O horizonte são 12 meses: no começo de cada mês há um trabalho marcado, atendido na visita que o agendador já faz, sem rotina nova. Os dois comandos da fila não levam valores, que saem da regra no serviço.

A regra não mexe no que está pago nem no que a pessoa mudou à mão. Pausar ou encerrar tira as futuras em aberto; retomar não traz de volta o que venceu na pausa. "Esta e as próximas" encerra a regra antes da ocorrência escolhida e abre outra, que leva as ocorrências dali em diante; o desfazer as devolve. Nessa mudança o dia novo fica no mesmo período.

Valor a receber é a mesma conta, com sentido próprio. A baixa cria uma entrada. Ele fica na previsão do mês, mesmo atrasado, e fora do saldo, do resultado e dos avisos até existir a entrada.

Calcular as ocorrências só na leitura evitaria linhas futuras, mas pagar, avisar, ajustar e copiar precisariam de um registro por ocorrência do mesmo jeito.
