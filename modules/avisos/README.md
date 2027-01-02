# Avisos

A central é o registro oficial dos avisos; Mac e e-mail serão canais que partem dela. O módulo não usa outro: quem tem prazo chega por uma fonte que o aplicativo liga, e Tarefas não o conhece.

## Portas

- `dominio`: as regras puras de horário, central e prévia do fuso.
- `contrato`: formatos dos comandos e das respostas.
- `interface`: `SinoDeAvisos` (com a Central), `avisoDaTarefa` para a folha da tarefa, `AjustesDeAvisos` e `PreviaDosAvisos` para a troca de fuso. Quem monta o aplicativo diz onde cada tipo abre o seu item.
- `servidor`: `criarAvisosNoServidor({ fontes, compromissos, ids, registrar })`. Quem tem prazo implementa `FonteDeAvisos`, e o aplicativo liga; o módulo não importa o outro. Se a hora do aviso é um campo do item, como na conta a pagar, a fonte dá `escolha` e `itensComAviso`, e não há pedido à parte.

- `interface` também dá `AvisoNoEvento`, a antecedência de um evento próprio.

- `local`: `montarAreaDeAvisos({ fontes, compromissos })`, a área do app sem conta.

## No app sem conta

Não há fila nem e-mail: o app grava o que mudou antes e depois de cada pedido e antes de ler os avisos, e o sistema agenda o que `proximasNotificacoes` devolve. Abrir o app, só, não grava: quem liga o sistema pede a lista ao abrir.

- A lista vem do mais próximo ao mais distante, no máximo 64, cada um com `id`, `tipo`, `item`, `disparo` (instante em UTC), `titulo` e `corpo`; o compromisso leva também `dia` e, se for evento próprio, `evento`. Quem liga troca todos os pendentes por ela.
- O `id` é o mesmo aviso ao longo das mudanças de hora, fuso e adiamento.
- Compromissos entram com 30 dias de antecedência; a central mostra os dois próximos dias, como no serviço.
- O que venceu com o app fechado conta como tocado. Aviso criado ou remarcado para hora já passada aparece só na central.

## Fila

Acompanha cada fonte e a conta, por causa do fuso. O trabalho leva só tipo e identificador; o de um aviso é acordado na hora dele e relê item, escolha, preferência e fuso antes de tocar. Como a fila só anda depois de uma resposta ou a cada 30 minutos, o toque pode sair com atraso num serviço parado; a central conta o vencido como tocado mesmo assim.

Com a tela parada o sino não consulta: marca a próxima leitura para a hora do próximo aviso, e relê pouco depois de um comando.

## Regras

- **Só no aplicativo.** Nenhum cliente de fora alcança os avisos até o ticket dos agentes (MC26-01).
- **A ocorrência é o horário de parede**: prazo, hora e antecedência. Trocar o fuso muda o instante, e não cria outra; mudar o prazo ou a hora cria outra e cancela a que não tocou.
- **O que tocou é história**: o registrado como tocado, ou visto, não se move nem se cancela. Na central, o vencido aparece no histórico mesmo antes de a fila chegar a ele.
- **A hora de tocar relê tudo.** O agendamento só acorda a fila; o que vale é o item, a escolha, a preferência e o fuso daquele momento. Vencido e não registrado, vale a hora em que a mudança veio.
- **Trocar o fuso** move o que não foi registrado. Hora nova no passado toca já, como atrasado; no futuro, espera.
- **Não se avisa do passado.** Se a hora já tinha passado quando a pessoa pediu ou mudou o prazo, não nasce aviso. Se só a fila atrasou, ele nasce e aparece como atrasado.
- **Horário de verão.** A hora que o relógio pula avança o tamanho do salto; a que se repete usa a primeira vez.
- **Adiar muda a mesma ocorrência.** O horário original continua gravado.

- **Canal de e-mail:** desligado por padrão para contas a pagar; a central continua independente. O toque grava a intenção na mesma transação. A reserva relê o item e a preferência e pede à Conta a elegibilidade do endereço. O cancelamento por link desliga só o e-mail. A suspensão será incluída nessa checagem quando LG-02 entrar ([ADR 0083](../../docs/adr/0083-aviso-de-conta-por-email.md)).

- **Compromisso** ([ADR 0094](../../docs/adr/0094-aviso-antes-de-compromisso.md)): chega por `FonteDeCompromissos`. Desligado, 5, 10, 15 ou 30 minutos, ligado com 10; o evento próprio pode ter outra antecedência, nenhuma ou voltar à geral (`padrao`), e o convite do Google segue a geral. A marca é o começo, e não a antecedência. O que já começou não avisa. A fila olha as próximas 48 horas quando algo muda, na hora de cada toque e uma vez por dia; a limpeza diária inclui quem já tinha evento; trocar o fuso não move esses avisos.

A resposta pronta do assistente usa a mesma Central e entrega somente avisos cujo título e destino estão disponíveis ao pedido. Os endereços dos itens são fornecidos pela montagem, sem nova dependência entre módulos.

A janela de aviso protege alterações na hora; uma escolha isolada de antecedência fecha sem pergunta. O rascunho interrompido vive apenas na memória da conta.
