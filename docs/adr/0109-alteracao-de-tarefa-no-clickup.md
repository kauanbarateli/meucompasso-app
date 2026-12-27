# Alterar uma tarefa no ClickUp passa pela operação confirmada

**Proposta.** É a primeira vez que a operação externa confirmada ([ADR 0020](0020-operacao-externa-confirmada.md)) sai para um serviço de fora. O ClickUp não tem escrita condicional nem chave contra pedido repetido, e isto decide o que o ciclo faz no lugar delas.

## Como a mudança anda

1. A janela pede a releitura da tarefa e das situações da lista. Quem lê é um trabalho da fila, com a credencial da conexão.
2. A pessoa escolhe a mudança sobre o que acabou de ser lido. Leitura com mais de dez minutos não serve para propor.
3. A proposta entra pela porta das operações, com o antes e o depois.
4. Depois da confirmação, o conector lê de novo. Se a versão ou algum campo mudou, a proposta volta para revisão e nada é enviado. Se não mudou, grava só os campos que a pessoa mudou.
5. Quando o ClickUp confirma, a cópia da tarefa é relida.

## O que o conector decide

- **Ler antes de gravar** faz as vezes da escrita condicional. Entre a leitura e a gravação há um intervalo em que outra pessoa pode alterar a tarefa, e a alteração dela é sobrescrita no campo que também mudamos. O ClickUp não oferece como fechar esse intervalo.
- **A prova de que gravou é o estado pedido estar lá**, e não a chave do pedido. Pôr o mesmo valor de novo não cria nada: não há comentário nem convite em dobro.
- **O prazo até quando um pedido sem resposta ainda pode gravar fica sem declarar** (`gravaAteMs: null`): não foi medido. Resposta perdida sem gravação termina em "conferir no ClickUp", à mão, e nunca é repetida sozinha.
- O prazo vai sem hora própria: o dia escolhido leva a hora que o prazo tinha, ou o meio do dia.

## O que muda no mecanismo

- `PedidoExterno` leva `titular`, a conta do aplicativo, para o conector buscar a credencial. Não vai à origem.
- A porta das operações diz quais estão em aberto por tipo (`emAberto`) e avisa quando a origem confirma (`aoConcluir`), na mesma transação do desfecho.
- O módulo das operações passa a ser montado no aplicativo. Os comandos e as consultas dele ficam **reservados ao aplicativo**: abrir para assistentes e agentes é outra decisão ([ADR 0029](0029-aparelho-com-vida-propria.md)). Os cinco comandos que decidem a operação são exceção ao silêncio da reservada: assistente, agente e Timbro recebem a recusa (403), antes de o conteúdo do pedido ser lido, como o FN-06 já prometia.
- A bateria dos conectores aceita a prova por estado (`porEstado`) e não exige que a origem receba o pedido quando ela já mudou: quem lê antes não chega a pedir.

Nenhuma tabela nova. O que a releitura traz (descrição com formatação, situações da lista e o momento da leitura) fica junto da cópia da tarefa, com o mesmo prazo e a mesma exclusão.

A relação é do módulo do ClickUp com `packages/servidor`, e a janela entra nas Tarefas por composição. O mapa de módulos não muda.

## App de Mac

A janela é a mesma da web e só funciona com internet: os comandos vão direto ao serviço, sem entrar na fila do aparelho, e sem rede a janela diz o motivo. O contrato da ponte ganha a tarefa relida e o detalhe da operação, e o app pede `operacoes.ler` e `operacoes.confirmar`. Quem já tinha entrado no app entra de novo para receber as duas.

## Fora

- Comentar, criar, delegar e alterar sem internet.
