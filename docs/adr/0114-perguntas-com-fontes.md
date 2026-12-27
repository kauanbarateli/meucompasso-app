# Perguntas com fontes

O assistente reúne as perguntas registradas pelos módulos na montagem, sem importar os módulos que as respondem. O Cofre não registra fontes; a montagem recusa sua presença. A fonte só é lida depois da autorização. A resposta pronta de Tarefas reutiliza o cálculo e os registros de `tarefasDeHoje`, inclusive as origens configuradas; devolve apenas título, horário, identificação e destino.

A resposta de próximos avisos reutiliza a Central de Avisos e os endereços fornecidos pela montagem; não exibe títulos que a sessão não pode ler.

A resposta pronta é local ao serviço e não tem caminho para chamar o fornecedor. Exige sessão, capacidade do módulo e permissões nativas das conexões; módulo desativado ou sem capacidade é citado como não consultado. A autorização de IA de cada fonte é exigida antes de ler conteúdo para qualquer pergunta livre, inclusive para o simulador. A pergunta livre e a persistência da conversa ainda não foram ligadas nesta etapa.
