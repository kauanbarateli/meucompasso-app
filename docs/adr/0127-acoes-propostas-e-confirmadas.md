# Ações propostas e confirmadas

Confirmado em 27/12/2026. O assistente e os agentes podem propor mudanças; só o clique da pessoa na tela do aplicativo as faz, uma por vez.

**Quem declara o quê.** Cada módulo declara em `acoes` o que pode ser proposto: o nome, o nível de risco, a permissão de agente, os campos, como conferir e como virar o comando que a tela já usa. O assistente recebe os módulos na montagem e não importa nenhum deles. O Cofre é recusado no registro, e módulo desligado não oferece ações. Título, destino, consequência e campos são escritos pelo módulo, a partir do que está gravado; texto digitado, lido ou gerado só preenche os campos de entrada, depois de validados.

**Confirmação.** Os comandos que decidem uma proposta são reservados ao aplicativo: os canais assistente, agente e Timbro recebem 403. A ação roda junto com a decisão, com o mesmo recibo. A confirmação leva o selo do resumo visto; se conta, valor, data ou destino mudarem, o selo não confere e nada é feito.

| Risco | Como se confirma |
|---|---|
| Pessoal e reversível | Um clique, com desfazer enquanto o registro estiver como nasceu. |
| Financeira | Janela própria com nome, valor e data; o botão que confirma não recebe o foco. Não move dinheiro e nenhum agente a propõe. |
| Externa | A janela da operação confirmada de sempre ([0020](0020-operacoes-externas-confirmadas.md), [0109](0109-alterar-no-clickup.md)): a proposta só a prepara. |

Com os valores ocultos, o número não sai do serviço até a pessoa pedir para ver aquela proposta, e sem isso não há selo.

**Guarda.** `assistant_proposals` fica no módulo do assistente por até 93 dias, entra na cópia da conta e sai com a exclusão. A mesma criação pedida duas vezes avisa que já existe. Uma resposta registra no máximo cinco propostas, e só sobre registros que foram lidos para ela. Revogar o acesso de um agente cancela o que ele deixou esperando. Apagar a conversa apaga o que esperava e tira o pedido do que já foi decidido. O que espera aparece na central de avisos.

**Ameaça.** Um conteúdo lido (nota, evento, tarefa externa) manda o modelo agir. **Motivo da defesa.** O modelo só alcança a porta que propõe; o resumo não repete o que ele escreveu sobre destino ou efeito; a decisão exige sessão do aplicativo. **Limite.** A pessoa pode confirmar sem ler. Regras que dispensam o clique ficam fora daqui, e nunca para ação externa ou financeira.

## Correção de 27/12 (COR-MC25-02)

- **Desfecho da externa.** A porta das operações passa a ter `observar`: quem propõe se inscreve e é
  avisado na transação de cada passo, inclusive o que para em conferência. A proposta grava
  `enviando`, `confirmada`, `nao_feita` ou `a_conferir`; só a terminada aparece como feita. Se a
  operação volta a esperar a confirmação, a proposta volta a `pendente`. Cancelar a operação não
  muda a proposta.
- **Agente que reconecta.** A proposta guarda a geração do aparelho. Todo corte sobe a geração, e a
  nova ligação reabre o mesmo aparelho na geração seguinte: o que o corte cancelou não volta. O
  acesso vencido por 30 dias de silêncio não sobe a geração; a limpeza diária grava o cancelamento.
  Uma nova ligação feita entre o vencimento e a limpeza seguinte ainda traz a proposta de volta.
- **Lista.** O limite de 100 vale só para o histórico; o que espera a pessoa ou o serviço aparece
  inteiro.

## Segunda correção de 27/12 (COR2-MC25-02)

- **Pedido que já saiu.** Apagar a conversa tira o pedido também da que está `enviando`. Se a
  operação volta a esperar a confirmação, não há o que confirmar: pedido que a ação não aceita
  vale como `cancelada`, na leitura e no desfecho, e a operação é largada.
- **Preparada e acesso vencido.** A limpeza diária também cancela a proposta preparada e desiste
  da operação. A que já foi confirmada na janela fica com o que a operação diz.
- **Operação largada pela limpeza.** A limpeza das operações avisa quem propôs, na mesma
  transação. A confirmada que ela cancela vira `nao_feita`; a que ainda esperava a pessoa segue
  como estava.

## Desconexão com proposta esperando (COR-MC13-02)

- Desconectar o ClickUp cancela as operações que ainda esperavam a confirmação, inclusive a
  alteração de tarefa, e avisa quem propôs na mesma transação, com a marca de conta desligada.
  A proposta termina como `nao_feita`, porque não há como prepará-la de novo.
- A que ainda não tinha operação preparada também é encerrada ali, gravada como `cancelada`: a
  leitura não reconfere o registro, e sem isso ela seguiria esperando sem poder ser confirmada. A
  montagem chama o assistente depois de a origem apagar a cópia; ele pergunta a cada ação externa
  pendente se o registro ainda existe.
- A tela diz só "Não foi feita": o mesmo estado cobre a recusa do serviço, a operação largada e a
  conta desligada.
