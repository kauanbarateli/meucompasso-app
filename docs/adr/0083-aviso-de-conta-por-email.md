# Aviso de conta a pagar por e-mail

A central continua sendo o registro do aviso. O canal de e-mail é opcional, desligado por padrão e tem cota própria na fila existente. O texto é fixo e não traz nome, valor ou vencimento. Para cada pessoa e horário, as ocorrências desse horário geram um único e-mail, com o mesmo identificador em todas as tentativas. A reserva confere cada conta e envia se ao menos uma continua elegível.

A reserva do envio relê a ocorrência, a conta a pagar e a preferência. Na mesma transação, uma única função da porta de servidor de Conta decide se a conta pode receber o aviso: a conta precisa existir, ter endereço confirmado e não estar suprimida. A suspensão de LG-02 será acrescentada nessa função quando essa frente entrar; a marca ainda não existe nesta base. Nenhuma chamada ao provedor fica dentro da transação.

O cancelamento usa um código opaco autenticado, vinculado à conta e ao tipo do aviso. GET mostra a página sem mudar preferências; POST aceita também o pedido padrão de cancelamento em um clique e desliga somente o canal de e-mail. Um código de outro tipo não autoriza alterar este canal.

A entrega participa da visita que já executa os trabalhos e o correio, sem uma consulta periódica adicional. O prazo pretendido de até 45 minutos depende da reserva em funcionamento e precisa ser provado com o simulador; não foi medido.
