# A Agenda lê os eventos das conexões

A Agenda lê a cópia do Google pela porta de servidor de Conexões, na transação do titular. Conexões seleciona somente calendários visíveis de conexões ativas com permissão de eventos. A Agenda reúne origens somente quando o identificador comum e a ocorrência original coincidem; faltando qualquer um, mantém compromissos separados.

A sessão com `agenda.detalhes` pode receber os dados das origens autorizadas. Sem essa capacidade, a Agenda entrega somente intervalos ocupados, sem identificador, conta, título, local, participantes, resposta ou link. A projeção nunca combina dados de uma origem oculta com outra visível. Falha temporária conserva a cópia, enquanto uma conexão que precisa de reconexão deixa de fornecer os eventos.

A projeção de recorrências é uma regra pura da Agenda e tem um único ponto de chamada. Os detalhes e as escolhas locais da pessoa não alteram o evento na origem. O servidor não registra conteúdo dos compromissos em diagnóstico.
