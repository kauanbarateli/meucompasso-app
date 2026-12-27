# 0031 · Marca de hábito: vale o último pedido

**Confirmada para MC14-01.** O envio sem resposta só sai de novo se ainda for o pedido; se não, o app lê o serviço e manda apenas o último, sem reenviar a marca desfeita.

**Limite conhecido.** Um envio antigo que chegue depois dessa releitura ainda é aceito quando o dia voltou ao valor que ele viu: a marca reaparece e a pessoa a desfaz com um clique.
Saída estudada e não adotada: gastar o identificador antigo com outro conteúdo antes de concluir, para o atrasado cair em `conflito_de_recibo`.
