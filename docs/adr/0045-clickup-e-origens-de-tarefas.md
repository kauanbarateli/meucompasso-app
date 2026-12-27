# 0045 · ClickUp entra em Tarefas por registro de origem

MC12-01 lê as tarefas atribuídas à pessoa pela conexão autorizada. O módulo `clickup` usa `conexoes` para autorização e acesso e `tarefas` para o formato de origem. Tarefas não importa ClickUp: a composição registra as origens na porta de Tarefas. Estudos pode usar o mesmo formato.

A projeção de cada origem preserva sua identificação e situação original. É uma leitura: não concede comandos de escrita na origem externa. A lista e o Painel continuam mostrando as tarefas próprias quando uma origem falha ou demora. A origem faz sua leitura com uma transação própria, vinculada ao titular; falha e prazo são informados sem texto, credencial ou conteúdo da origem no diagnóstico. Sem origem registrada, a experiência de Tarefas não muda.

O ClickUp continua dono do estado compartilhado. A mesma tarefa acessível por conexões diferentes é uma única projeção enquanto alguma conexão mantiver o acesso. A gravação ou alteração no ClickUp fica para MC13-01. O conector recebe o transporte por parâmetro, e o ensaio usa somente o simulador.
