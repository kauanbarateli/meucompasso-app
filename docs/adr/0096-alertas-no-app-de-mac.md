# Alertas no app de Mac

**Proposta.** O Mac agenda no sistema o que a central de avisos prevê, para tocar na hora mesmo sem internet. Nenhuma regra nova de quando avisar.

## Módulo novo

`apps/mac/Packages/Alertas` planeja os pedidos (os mais próximos, identificador, texto, o que mudou) e declara a porta da central de notificações. Não depende de outro módulo. **Relação nova: `Casca` → `Alertas`**, que junta a relação da central, o que a cópia local diz e o sistema. A implementação sobre o `UserNotifications` fica na casca e só o app de verdade a cria: o ensaio e os testes não a tocam.

## De onde vem a relação

A casca pede `centralDeAvisos` de carona na sincronização (cada recebimento e cada envio aceito) e ao abrir, sem ciclo próprio. A resposta é guardada cifrada com a chave da cópia, na pasta da conta.

**Por que não entrou na cópia por tipos ([ADR 0081](0081-tipos-da-copia-no-mac.md)).** Cada tipo da cópia sai de uma vista do banco, o que pede migração, e esta entrega não tem. E o que o alerta precisa não está numa tabela só: o título é do módulo do item, lido pela porta dele na hora da consulta. Uma vista o buscaria nas tabelas de outro módulo.

## Decisões

- **No máximo 64 pedidos**, os mais próximos. Repõem ao sincronizar e ao abrir.
- **O identificador leva um resumo da conta** e o do aviso. Saída, troca, aparelho encerrado, conta suspensa ou excluída e os 30 dias sem contato cancelam tudo antes de qualquer outra coisa; a relação guardada sai junto. Ao abrir, sai o que for de outra conta.
- **Só o que mudou é refeito**: hora e texto formam a assinatura do pedido.
- **O que a cópia já mostra concluído, excluído, pausado ou cancelado não é agendado**, com a fila por cima. Assim concluir sem rede cancela na hora.
- **Nada depois do prazo sem contato**: o app não mostraria o item.
- **Texto genérico por padrão.** Mostrar o título é escolha por Mac, e vale só para tarefa e evento: conta a pagar, ou tipo que venha a existir, nunca mostra nome nem valor.
- **A explicação vem antes do pedido do macOS**, no primeiro aviso previsto. Negada, a central segue e Ajustes diz onde mudar.
- **O clique passa pelo caminho de sempre**: a pergunta pelo texto por salvar e a conferência de acesso da página. O de outra conta não abre nada.

## Limites

- A tela da Central continua pedindo internet.
- O que muda em outro aparelho só chega aos alertas na sincronização seguinte.
- Sem rede, mudar o horário de uma tarefa mantém o alerta na hora antiga até sincronizar, e item criado sem rede ainda não tem alerta: quem calcula é a central.
- Desligado o Mac, não há aviso remoto.
- O toque num Mac de verdade, o pedido de permissão do macOS e o clique com o app fechado **não foram medidos**.
