# ADR 0113 — Alteração confirmada de evento do Google

**Confirmado para construção em MC11-04.**

## Decisão

Criar, alterar e excluir eventos da própria agenda passam pelo ciclo de operação externa do ADR 0020. A autorização adicional é `calendar.events.owned`, pedida apenas quando a pessoa tenta escrever e vinculada à identidade Google verificada. O acesso de leitura continua quando a escrita é recusada. Apenas uma agenda própria e um evento organizado pela pessoa ou que permita alterações de convidados podem ser alterados. O pedido leva a etag observada; uma versão diferente volta para revisão humana. O envio contém somente os campos escolhidos. O aviso aos convidados é uma escolha explícita. Uma ocorrência e uma série são alvos diferentes. A criação usa um identificador sorteado uma vez na janela, inclusive quando a resposta se perde. Chamadas ao Google acontecem fora de transações do banco e usam somente o simulador nesta entrega.

A descrição nova, quando escolhida, pode permanecer em `external_operations.content` enquanto a operação está aberta. O ciclo existente apaga o conteúdo ao concluir, cancelar ou recusar e usa seu prazo habitual para operações esquecidas. Se a pessoa não mudou a descrição, ela não aparece no conteúdo. A descrição anterior nunca é persistida: a proposta guarda somente a etag e um HMAC do texto lido, ligado à conta, à conexão e ao evento pela chave do serviço. A janela busca o texto anterior no Google por uma consulta `deFora`, sem transação aberta. Se ele não puder ser mostrado, a descrição não pode ser confirmada; as outras mudanças continuam disponíveis. Uma etag diferente exige nova revisão. Na conferência de resposta perdida, o valor atual é comparado ao texto novo.

Descrição anterior não entra no evento copiado, no diagnóstico, no histórico concluído nem na cópia do Mac. Descrição nova não integra esses dados; enquanto houver proposta aberta, fica somente no conteúdo transitório da operação. Título, local, descrições e endereços não entram em diagnóstico.

Se a origem estiver indisponível depois do reinício, a pessoa reencontra a proposta pelo evento e escolhe retirar a descrição. O ciclo cancela a proposta anterior e cria outra, na mesma transação, preservando a etag e os demais campos. Essa nova proposta exige confirmação; não é enviada sozinha.

Ao desligar a Agenda, desconectar ou perder a permissão, o ciclo encerra apenas os tipos da Agenda da conexão e avisa quem propôs. Propostas e confirmações ainda não enviadas são canceladas e perdem o conteúdo. Chamadas que podem ter saído passam a conferência manual com conteúdo saneado; não se afirma se ocorreram. A revisão muda na mesma transação para que uma resposta antiga não restaure o conteúdo.

## Consequências

A confirmação depende de uma leitura atual e de rede. Uma origem que não fornece prova suficiente deixa a operação em revisão, sem repetição automática. O acesso de outra conta, a mudança de permissão ou o desligamento da integração impedem a escrita. A exclusão da conta e a exportação seguem as regras já existentes para operações externas e conexões.
