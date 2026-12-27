# Sair da conta no Mac

**Proposta.** Sair apaga deste Mac o que é da conta e encerra no serviço o aparelho que saiu. Complementa o [ADR 0029](0029-aparelho-com-vida-propria.md).

## No app

- **A pessoa decide sobre o que não foi enviado:** enviar agora, continuar na conta ou descartar, com o número e uma confirmação. Se o número crescer entre a tela e o pedido, nada é apagado.
- **A saída é anotada antes de apagar** e a marca sai por último. Interrompida, termina na abertura seguinte, antes de qualquer tela.
- **Saem** o acesso, a cópia, as chaves dela, a fila, as sobras do Drive em disco, o que a janela web guardou e a janela com o histórico. **Ficam** o valor de instalação, que faz o serviço reconhecer o mesmo Mac, e as preferências de janela e zoom. O arquivo original do Drive nunca é tocado.
- **Cada conta tem a sua pasta,** com um resumo do identificador no nome, e as suas chaves.

## Enquanto a conta está no Mac

- **Cada pedido confere a conta da fila contra a do acesso,** antes de sair. Divergindo, não sai.
- **30 dias sem o serviço responder travam a leitura** e pedem entrada, sem apagar nada. A primeira resposta do serviço libera. O prazo usa o maior instante que o Mac já mostrou, e anotação ilegível conta como vencida. Saber a conta sem rede não vale como contato.
- **Aparelho encerrado a distância** trava no próximo contato, pausa o envio e mantém as pendências.
- **Pendência parada há mais de 60 dias** vai para conferência e não sai sozinha: é a regra do motor de sincronização.

## No serviço

- **`POST /oauth/aparelho/encerrar` encerra o aparelho do próprio acesso,** e nenhum outro. Só vale o acesso de um aplicativo da lista, sem cookie. `/oauth/oauth2/revoke` continua sem atendimento: a biblioteca derrubaria todos os aparelhos da pessoa.
- **Sem resposta, a saída local acontece mesmo assim,** e o app diz que o aparelho continua na lista até ser encerrado em Ajustes. O acesso apagado deste Mac não é usado de novo, e o aparelho perde o acesso em 30 dias sem contato.

## Limites

- **O aviso não sobrevive a uma queda** entre o acesso apagado e o fim da limpeza.
- **Encerrado no serviço e sem poder apagar o acesso local,** o app continua na conta e a próxima leitura é recusada: a pessoa entra de novo, e o envio fica pausado até lá.
