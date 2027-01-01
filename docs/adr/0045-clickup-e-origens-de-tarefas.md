# 0045 · ClickUp entra em Tarefas por registro de origem

MC12-01 lê as tarefas atribuídas à pessoa pela conexão autorizada. O módulo `clickup` usa `tarefas` para o formato de origem. Autorização e acesso chegam por portas fornecidas pela composição: ClickUp e Conexões não se importam. Tarefas não importa ClickUp: a composição registra as origens na porta de Tarefas. Estudos pode usar o mesmo formato.

A composição registra o conteúdo do serviço por uma propriedade genérica na interface de Conexões; Conexões não conhece os módulos que a preenchem.

A projeção de cada origem preserva sua identificação e situação original. É uma leitura: não concede comandos de escrita na origem externa. A lista e o Painel continuam mostrando as tarefas próprias quando uma origem falha ou demora. A origem lê vinculada ao titular, em transação própria ou na do pedido. A que só lê o banco do serviço, como a do ClickUp, usa a do pedido, para não segurar duas conexões, e se isola com um ponto de volta, com prazo próprio de 2 s no banco; falha e prazo são informados sem texto, credencial ou conteúdo da origem no diagnóstico. A origem de ClickUp responde apenas às sessões de primeira parte; a sessão delegada continua recebendo só as tarefas próprias. Sem origem registrada, a experiência de Tarefas não muda.

O ClickUp continua dono do estado compartilhado. A mesma tarefa acessível por conexões diferentes é uma única projeção enquanto alguma conexão mantiver o acesso. A gravação ou alteração no ClickUp fica para MC13-01. O conector recebe o transporte por parâmetro, e o ensaio usa somente o simulador.

A ordem externa é da pessoa: o ClickUp conserva sua posição em tabela própria ligada ao vínculo local, inclusive após desconectar. A composição expõe a mesma regra do Quadro e a gravação das posições de cada origem; o movimento nunca altera a situação no serviço externo. O detalhe de leitura recebe espaço, lista e endereço HTTPS validado pela origem.

## Busca sem guardar (MC12-02)

Encontrar as demais tarefas lê o ClickUp na hora e não grava nada. Entra pelo mesmo caminho da busca geral ([ADR 0098](0098-busca.md)): uma consulta com `entradaNoCorpo`, por `POST /api/v1/consultas/<nome>`, para o termo não ir para o endereço nem para o registro. Não há porta própria. A diferença é só dentro do serviço: uma consulta comum carrega e monta dentro da transação da pessoa, e nenhuma chamada ao ClickUp pode acontecer com transação aberta. Por isso estas declaram `deFora` (`consultaDeFora`), que roda fora dela e lê o banco em transações curtas, depois de conferidos interruptor, aceite e módulo desativado. O ClickUp não procura por título, então o serviço lê páginas das listas e dos espaços escolhidos, dez por vez, e compara; o que sobra é dito como resultado parcial. Por identificador, abre qualquer tarefa que a conta alcança. No Mac é a consulta de sempre da ponte, com prazo longo: vai ao serviço, nunca à cópia, e sem rede a tela diz que falta internet.
