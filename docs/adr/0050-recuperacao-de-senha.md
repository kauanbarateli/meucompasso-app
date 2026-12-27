# Recuperação de senha e encerramento de sessões

O serviço emite um link de uso único para o e-mail confirmado. O pedido público recebe a mesma resposta com ou sem conta. A troca em Meu perfil pede a senha atual e a sessão da conta que abriu a tela.

## Resposta uniforme

No Postgres local, o teste de API intercalou 100 pedidos com conta e 100 sem conta, após cinco pares de aquecimento. As médias da recuperação foram 1,013 ms e 0,742 ms, com diferença de 0,271 ms. Na entrada com senha incorreta e com e-mail inexistente foram 92,755 ms e 87,429 ms, com diferença de 5,326 ms. A medição usa o tratador no processo, a caixa local e contas sintéticas. Ela não inclui a latência de uma hospedagem ou de um provedor real.

## Segredo e reuso

O serviço sorteia o token e registra só o resumo, o titular e o vencimento de uma hora. Com a credencial travada, consome o link, grava o derivado da nova senha e cancela os demais links da conta na mesma transação. Se a transação falhar, o link ainda vale. O endereço do link vem da configuração do serviço e o token fica no fragmento, que a tela retira assim que o lê. A aplicação o envia no corpo do pedido à própria origem.

As páginas de recuperação e as rotas de pedir, conferir e definir a nova senha são públicas para quem está sem acesso. Pedir tem a mesma resposta para qualquer endereço. Conferir e definir exigem o token, entregue só ao e-mail confirmado. A troca em Meu perfil confere a sessão e o aceite vigente antes de ler o corpo.

A cópia de segurança leva o resumo, o titular e a validade conforme o catálogo. A liberação da restauração esvazia essa tabela junto com os outros acessos temporários. A pessoa precisa pedir outro link, mesmo que o prazo do anterior ainda esteja aberto.

## Sessões

A troca autenticada conserva a sessão que a autorizou. A recuperação encerra todas. O gatilho de senha encerra os aparelhos e códigos em trânsito na mesma transação. Os tokens dos aparelhos continuam sujeitos ao [ADR 0029](0029-aparelho-com-vida-propria.md).

Uma resposta de leitura atrasada podia repor o cookie da conta A após a entrada da conta B. Só a entrada emite o identificador de sessão. Leituras renovam o prazo exclusivamente no banco. O cookie HttpOnly fica disponível para até 400 dias. O serviço recusa a sessão depois de 30 dias sem uso e a limpeza retira a linha após a folga de um dia. O prazo do cookie limita também uma sessão de uso contínuo. Cookies emitidos antes da mudança mantêm o vencimento com que chegaram ao navegador.

## Entrega e repetição

O pedido grava o resumo do link antes da resposta. No desenvolvimento, um envio em segundo plano deposita a mensagem na caixa local. A troca concluída também agenda o aviso, se o endereço estiver confirmado. A entrega nunca condiciona a resposta de recuperação ou de troca. O registro de cada tentativa contém evento, tipo da mensagem, duração, código e contagem. O texto do erro do provedor e os dados da mensagem ficam fora dele.

O OP-03 põe o envio na fila de trabalhos. A fila será responsável pelas novas tentativas, a partir do tipo da mensagem e do titular interno da tarefa. O executor busca o endereço confirmado no momento de enviar. Quando precisar repetir uma recuperação, emite um link novo, porque o trabalho não guarda o endereço, o link, o token ou o corpo da mensagem. O histórico de execução guarda os horários, a contagem de tentativas e códigos controlados, com a mesma restrição para o diagnóstico. Nesta entrega, a caixa simulada é volátil e o processo não retoma uma entrega interrompida.

O envio depende do acesso ao e-mail. O limite de tentativas é do MC03-04 e o atendimento a quem perdeu o endereço é do OP-04.
