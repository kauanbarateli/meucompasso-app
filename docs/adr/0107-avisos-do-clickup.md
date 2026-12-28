# 0107 · Avisos do ClickUp são pistas para reler

O provedor sintético envia bytes e uma assinatura por canal; o serviço verifica a assinatura dos bytes recebidos antes de interpretar qualquer conteúdo. A chave fica cifrada na área de segredos, separada da cópia dos dados. Uma rota opaca identifica apenas a conexão e seu titular; a gravação ocorre no papel desse titular.

O aviso identifica a tarefa e a sequência, mas não atualiza a cópia: registra-se a pista e agenda-se a releitura autorizada na mesma transação antes de responder. Duplicatas e sequências antigas não criam trabalho. Avisos de uma tarefa são agrupados. A releitura usa a credencial, geração e listas escolhidas; uma página tardia não publica sobre outra geração ou carga. A conferência periódica é a recuperação quando avisos faltam ou o canal cai.

O módulo desativado confirma e ignora, sem registrar nem agendar. O diagnóstico contém só tipo, duração, código e contagem, nunca corpo, assinatura, credencial ou conteúdo de tarefa. Neste ticket o transporte e os canais são sintéticos: o comportamento de uma conta real e a interoperabilidade com o ClickUp ainda não foram medidos.

A conferência periódica sintética usa intervalo fixo de 15 minutos. Não se mediu latência de ponta a ponta nem foi implementada adaptação por atividade da pessoa.

A corrente da conferência pertence ao canal: enquanto ele existe, sempre há a próxima marcada, inclusive quando a fila desiste da anterior. Sem sucesso, a espera cresce até um dia. O módulo de Conexões não conhece o ClickUp: o provedor oferece `aoAutorizar`, chamado na transação da autorização, e a montagem entrega a função do ClickUp que remonta canal e conferência. Desativar o ClickUp apaga canal, chave, avisos e cargas pela metade; religar recria a partir das listas escolhidas, sem depender de trabalhos que a limpeza da fila já pode ter removido.

Avisos e marcas de ordem saem em trinta dias. Entre uma lista publicada e a carga seguinte pedida pela conferência passa ao menos um minuto, por conexão; o pedido da pessoa não espera. Começar uma carga, receber uma página do meio e guardar a chave do canal não marcam a conexão como atualizada.

A entrada anônima roda no papel do serviço, que não usa o esquema `public`. A função que devolve só o titular do canal fica em `channel_entry`.

Sem o serviço de canais, a conferência segue: carrega as tarefas, apaga o que venceu e marca a seguinte para dali a 15 minutos, sem tocar no canal. Uma carga que só espera porque falhou é refeita pela conferência, no máximo uma vez por intervalo; a espera que o ClickUp pediu não é encurtada.

Título acima de 200 caracteres e descrição acima de 10.000 entram na cópia cortados, com reticências e a marca `cortada`: recusá-los prenderia a lista inteira. O texto inteiro fica na origem, e a tarefa que não cabe não se altera por aqui.


O catálogo separa as duas esperas: a que o ClickUp pediu (`esperando`) e a repetição do que falhou (`semResposta`). Um segundo aviso dentro do intervalo entre cargas é esperado pela própria entrada do aviso, depois da resposta, por no máximo 100 segundos; só uma espera por canal em cada instância. Isso depende de a hospedagem manter a rota viva e não foi medido numa hospedagem real.

Quando o processo cai na última tentativa de um trabalho cujo módulo tem o que acertar, a posse é renovada e o executor grava a falha e a desistência na mesma transação. Se a desistência falhar, o trabalho fica para uma tomada adiante.
