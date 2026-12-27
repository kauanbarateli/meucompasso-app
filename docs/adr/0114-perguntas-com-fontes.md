# Perguntas com fontes

O assistente reúne as perguntas registradas pelos módulos na montagem, sem importar os módulos que as respondem. O Cofre não registra fontes; a montagem recusa sua presença. A fonte só é lida depois da autorização. A resposta pronta de Tarefas reutiliza o cálculo e os registros de `tarefasDeHoje`, inclusive as origens configuradas; devolve apenas título, horário, identificação e destino.

A resposta de próximos avisos reutiliza a Central de Avisos e os endereços fornecidos pela montagem; não exibe títulos que a sessão não pode ler.

A resposta pronta é local ao serviço e não tem caminho para chamar o fornecedor. Exige sessão, capacidade do módulo e permissões nativas das conexões; módulo desativado ou sem capacidade é citado como não consultado. A autorização de IA de cada fonte é exigida antes de ler conteúdo para qualquer pergunta livre, inclusive para o simulador. A pergunta livre guarda a conversa por até 90 dias, e a exclusão pedida é anotada também fora do banco.

Propostas são dados opcionais da resposta estruturada. A montagem entrega ao assistente as portas de ações disponíveis e de registro; o registro valida cada ação e os registros efetivamente consultados na mesma transação que conclui a conversa. O texto da conversa não contém propostas não validadas. Nenhum texto confirma ou executa ação: a confirmação vem somente da interação da pessoa no componente de propostas.
Ao apagar uma conversa, a mesma transação remove as propostas pendentes associadas; o que já foi decidido fica no histórico sem o pedido nem a ligação com a conversa.

Uma conversa que vence pelo prazo de 90 dias pode voltar de uma cópia anterior apenas até a limpeza seguinte.

A exclusão pedida deixa uma marca sem conteúdo e agenda sua anotação fora do banco; enquanto a anotação estiver pendente, uma restauração anterior ainda pode reabrir a conversa. A fila repete até registrar.

A pergunta livre usa o índice para ordenar candidatos por termos e limita o que lê. Quando há recorte, informa que a consulta é parcial; uma fonte que não couber não interrompe as outras. Esses limites ainda não foram medidos.

Enquanto Estudos compuser o cálculo de hoje sem uma autorização própria para IA, a pergunta livre não lê esse cálculo e cita Estudos como não consultado; a resposta pronta continua disponível pelas permissões da pessoa.

A resposta pronta de hoje é montada no serviço, inclui Estudos e não chama IA. Na pergunta livre, Estudos não é enviado ao fornecedor e aparece em Não consultei como ainda não autorizado para leitura pela IA.

Quando uma fonte autorizada e ligada é consultada sem encontrar registros, a pergunta pode seguir ao fornecedor sem conteúdo de registros, com as ações disponíveis; a resposta informa que nada foi encontrado. A autorização volta a ser conferida antes do envio e ao concluir a conversa.
