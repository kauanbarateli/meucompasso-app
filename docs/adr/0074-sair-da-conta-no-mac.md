# Sair da conta no Mac

**Proposta.** Sair apaga deste Mac o que é da conta e encerra no serviço o aparelho que saiu. Complementa o [ADR 0029](0029-aparelho-com-vida-propria.md).

## No app

- **A pessoa decide sobre o que não foi enviado:** enviar agora, continuar na conta ou descartar, com o número e uma confirmação. O app conta de novo na hora de apagar: se o número mudou, nada é apagado e a pergunta volta.
- **Saindo, a janela fica presa:** sem Escape, sem navegação e sem pedido que crie ou envie mudança.
- **A saída vale para a conta que a janela mostra.** Se o acesso guardado já é de outra, nada é feito.
- **A saída é anotada na hora de apagar** com o número confirmado, e a marca sai por último. Interrompida, é retomada na abertura seguinte, antes de qualquer tela: com o acesso ainda guardado, o app conta de novo e pergunta se mudou; com o acesso já apagado, a limpeza vai até o fim.
- **Saem** o acesso, a cópia, as chaves dela, a fila, as sobras do Drive em disco, o que a janela web guardou e a janela com o histórico. **Ficam** o valor de instalação, que faz o serviço reconhecer o mesmo Mac, e as preferências de janela e zoom. O arquivo original do Drive nunca é tocado.
- **Cada conta tem a sua pasta,** com um resumo do identificador no nome, e as suas chaves.

## Enquanto a conta está no Mac

- **Cada pedido confere a conta da fila contra a do acesso,** antes de sair. Divergindo, não sai.
- **30 dias sem o serviço responder travam a leitura** e pedem internet (“conecte à internet para continuar”), sem apagar nada. A primeira resposta do serviço libera. O prazo usa o maior instante que o Mac já mostrou, e anotação ilegível conta como vencida. Saber a conta sem rede não vale como contato.
- **Aparelho encerrado a distância** trava no próximo contato, pausa o envio e mantém as pendências.
- **Pendência parada há mais de 60 dias** vai para conferência e não sai sozinha: é a regra do motor de sincronização.

## No serviço

- **`POST /oauth/aparelho/encerrar` encerra o aparelho do próprio acesso,** e nenhum outro. Só vale o acesso de um aplicativo da lista, sem cookie, e só o da entrada mais nova daquele aparelho: o pedido que chega depois de a pessoa entrar de novo é ignorado. A geração do pedido é a do próprio acesso, e o app não a informa. O corpo não é lido: o serviço publicado entrega um fluxo vazio mesmo quando nada veio na rede, e exigir a falta dele recusava todo pedido. `/oauth/oauth2/revoke` continua sem atendimento: a biblioteca derrubaria todos os aparelhos da pessoa.
- **Sem resposta, a saída local acontece mesmo assim,** e o app diz que o aparelho continua na lista até ser encerrado em Ajustes. O acesso apagado deste Mac não é usado de novo, e o aparelho perde o acesso em 30 dias sem contato.
- **O cliente de transcrição também encerra a própria ligação** pelo mesmo POST, sem cookie. A lista de clientes é fechada: Mac e o cliente nativo de transcrição configurado. A chave do acesso identifica conta, cliente, aparelho e geração; não se aceita um identificador escolhido pelo pedido. A repetição com o mesmo acesso válido, mesmo ao mesmo tempo, responde `204`, sem modificar outra ligação, sessão ou transcrição já recebida. Um acesso anterior a nova entrada não encerra a entrada nova.
- **Acesso vencido ou inválido recebe `401` e não encerra a ligação.** O cliente de transcrição apaga a credencial local mesmo assim; a pessoa pode encerrar a ligação pela página Dispositivos. Uma falha de rede tem o mesmo limite: a ligação continua até ser encerrada ou vencer.
- **Ameaça e limite:** uma credencial roubada pode encerrar sua própria ligação enquanto válida, mas não escolhe outra conta ou aparelho. A validação de geração protege contra um pedido atrasado; a rota não autentica um acesso vencido.

## Limites

- **Mudado o número durante a espera,** o serviço já encerrou o aparelho: continuando na conta, a pessoa entra de novo, e as pendências seguem no Mac.
- **O aviso não sobrevive a uma queda** entre o acesso apagado e o fim da limpeza.
- **Encerrado no serviço e sem poder apagar o acesso local,** o app continua na conta e a próxima leitura é recusada: a pessoa entra de novo, e o envio fica pausado até lá.
