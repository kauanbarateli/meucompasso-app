# Recuperação de senha e encerramento de sessões

O serviço emite um link de uso único para o e-mail confirmado. O pedido público recebe a mesma resposta com ou sem conta. A troca em Meu perfil pede a senha atual e a sessão da conta que abriu a tela.

## Resposta uniforme

No Postgres local, o teste de API intercalou 100 pedidos com conta e 100 sem conta, após cinco pares de aquecimento. As médias da recuperação foram 1,013 ms e 0,742 ms, com diferença de 0,271 ms. Na entrada com senha incorreta e com e-mail inexistente foram 92,755 ms e 87,429 ms, com diferença de 5,326 ms. A medição usa o tratador no processo, a caixa local e contas sintéticas. Ela não inclui a latência de uma hospedagem ou de um provedor real.

## Segredo e reuso

O serviço sorteia o token e registra só o resumo, o titular e o vencimento de uma hora. Um novo pedido mantém os links anteriores para que terceiros não consigam derrubá-los. A troca em Meu perfil e a recuperação gravam o derivado e cancelam todos os links pendentes da conta na mesma transação, com a credencial travada. Se a transação falhar, os links mantêm o prazo original. O endereço do link vem da configuração do serviço e o token fica no fragmento, que a tela retira assim que o lê. A aplicação o envia no corpo do pedido à própria origem.

As páginas de recuperação e as rotas de pedir, conferir e definir a nova senha são públicas para quem está sem acesso. Pedir tem a mesma resposta para qualquer endereço. Conferir e definir exigem o token, entregue só ao e-mail confirmado. A troca em Meu perfil confere a sessão e o aceite vigente antes de ler o corpo. As rotas de senha limitam a leitura de JSON a 8 KB, como o cadastro.

A cópia de segurança leva o resumo, o titular e a validade conforme o catálogo. A liberação da restauração esvazia essa tabela junto com os outros acessos temporários. A pessoa precisa pedir outro link, mesmo que o prazo do anterior ainda esteja aberto.

## Sessões

A entrada por senha, incluindo a tela de autorização OAuth, confere o derivado verificado sob uma trava compartilhada e grava a sessão na mesma transação. O cálculo do derivado fica fora da trava. A troca toma a trava exclusiva e apaga todas as sessões anteriores, inclusive a que autorizou a troca. Em Meu perfil, a resposta entrega um novo identificador de sessão ao navegador. Na recuperação, a pessoa entra com a senha nova.

As duas formas de troca encerram as concessões OAuth da conta conforme o [ADR 0019](0019-autorizacao-unica-de-clientes.md). A mesma transação encerra os aparelhos e os códigos em trânsito conforme o [ADR 0029](0029-aparelho-com-vida-propria.md). A próxima ação que precisa de sessão pede nova entrada no Mac, que conserva a tela atual e a fila local conforme o fluxo existente.

Uma resposta de leitura atrasada podia repor o cookie da conta A após a entrada da conta B. A entrada e a troca em Meu perfil emitem um identificador de sessão. Leituras renovam o prazo exclusivamente no banco. O cookie HttpOnly fica disponível para até 400 dias. O serviço recusa a sessão depois de 30 dias sem uso e a limpeza retira a linha após a folga de um dia. O prazo do cookie limita também uma sessão de uso contínuo. Cookies emitidos antes da mudança mantêm o vencimento com que chegaram ao navegador.

## Entrega e repetição

O pedido grava o resumo do link antes da resposta. No desenvolvimento, um envio em segundo plano deposita a mensagem na caixa local. A troca concluída também agenda o aviso, se o endereço estiver confirmado. A entrega nunca condiciona a resposta de recuperação ou de troca. O registro de cada tentativa contém evento, tipo da mensagem, duração, código e contagem. O texto do erro do provedor e os dados da mensagem ficam fora dele.

O OP-03 põe o envio na fila de trabalhos. A fila será responsável pelas novas tentativas, a partir do tipo da mensagem e do titular interno da tarefa. O executor busca o endereço confirmado no momento de enviar. Quando precisar repetir uma recuperação, emite um link novo, porque o trabalho não guarda o endereço, o link, o token ou o corpo da mensagem. O histórico de execução guarda os horários, a contagem de tentativas e códigos controlados, com a mesma restrição para o diagnóstico. Nesta entrega, a caixa simulada é volátil e o processo não retoma uma entrega interrompida.

O envio depende do acesso ao e-mail. O limite de tentativas é do MC03-04 e o atendimento a quem perdeu o endereço é do OP-04.
