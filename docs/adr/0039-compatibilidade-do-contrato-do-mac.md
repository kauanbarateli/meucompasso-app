# 0039 · Evolução das respostas para o app de Mac

O Swift confere cada resposta antes de entregá-la à página do app. Uma lista só passa se todos os seus itens tiverem o formato que a versão instalada conhece. Uma situação nova em um campo de opções fechadas muda esse formato. Transformá-la em outra situação ou tirar só a tarefa da lista mudaria o sentido do registro e os contadores. Um campo opcional como `position` é compatível com leitores antigos que o ignoram. O Quadro precisa preservá-lo para refazer a ordem gravada.

Antes de enviar uma situação nova a um app instalado, publique uma versão do app que a reconheça e configure `VERSOES_MINIMAS` para a primeira versão compatível. Se o serviço continuar atendendo apps mais antigos, mantenha para eles um contrato de leitura versionado e compatível. Enquanto a versão mínima ainda aceitar o leitor antigo, a resposta destinada a ele só pode conter as situações que ele conhece.

O serviço confere `x-app-version` e `x-app-contract` antes de acessar o banco. Uma versão abaixo de qualquer dos mínimos recebe HTTP 426 com `app_desatualizado`, sem recibo. O app oferece “Atualize o app” no lugar da leitura. As chamadas do navegador sem esses cabeçalhos seguem a versão da web. Esta regra de publicação usa a configuração de versões já existente.

## Movimento sem internet

No Mac, quando há cópia e fila de escrita disponíveis, mover uma tarefa sem internet atualiza a cópia e guarda o comando na fila para envio quando a conexão voltar. O serviço continua responsável por aceitar ou apontar conflito no envio. Tarefas cuja situação depende de uma origem externa precisam de conexão com essa origem.

Onde não há fila de escrita, o Quadro desabilita o movimento e as ações que mudam a situação e mostra o motivo junto do cartão. Assim não promete uma alteração que não pode guardar.
