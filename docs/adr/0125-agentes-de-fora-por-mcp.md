# Agentes de fora por MCP

**Contexto.** A pessoa quer que o Claude Code ou o Codex consulte o que ela tem e proponha mudanças, com o que ela marcar, e quer cortar o acesso quando quiser (MC26-01). O agente leva dados para fora do serviço, e texto lido por ele pode tentar mandar nele.

**Decisão.**

- **Autorização.** A mesma dos aplicativos ([ADR 0019](0019-autorizacao-unica-de-clientes.md)). Há dois clientes fixos, `agente-claude-code` e `agente-codex`, cadastrados por migração, com PKCE e retorno no próprio computador. O cadastro aberto continua desligado. A pessoa marca, no aceite, o que o agente pode ver e propor; nada vem marcado.
- **O acesso só abre o MCP.** O token de um agente não vale em `/api/v1`, nas páginas nem nas rotas de conta: a identidade só o reconhece quando quem pergunta é o servidor MCP, e este não aceita outro.
- **Um aparelho por agente.** O agente entra em `identity.device`, um por conta, sem pedir dados de instalação. Último uso, vencimento sem contato, troca de senha e revogação são os dos aparelhos.
- **Ferramentas.** A de consulta é uma consulta que o módulo dono declarou (`ferramentas`), feita pelo mesmo caminho da API com a sessão do agente: capacidade, aceite, módulo desligado e titular são conferidos onde sempre foram. Só consulta delegável entra; a reservada ao aplicativo não se declara. A de propor vem da porta das ações propostas (ADR 0127), só das ações que dizem qual capacidade de agente exigem. Não há ferramenta que confirme.
- **ClickUp.** As tarefas trazidas de lá só o aplicativo lê junto das outras. Para o agente propor concluir uma, o módulo do ClickUp declara uma consulta própria, com a capacidade `clickup.ler`, marcada no aceite.
- **O que o agente não pede.** A lixeira das tarefas fica fora da ferramenta. Texto incompleto, caractere nulo e corpo acima de 32 KiB são recusados na entrada.
- **Proposta e acesso vivo.** A proposta só é gravada com o aparelho vivo, conferido depois de travar o contador da conta, para a revogação não passar no meio. A pendente de um aparelho encerrado, por revogação, senha nova, renovação reutilizada ou 30 dias sem uso, conta como cancelada. Cada agente deixa no máximo 20 esperando.
- **Registro e falha.** Propor, listar e o limite deixam registro com cliente, ferramenta e resultado. A recusa volta com a mensagem dela; o resto volta genérico, e só o tipo do erro é anotado.
- **Revogação.** Na mesma transação em que o acesso é cortado, saem as propostas pendentes daquele agente. A Conta não conhece o Assistente: quem monta diz o que sai junto.
- **Assistente desligado.** Quem desliga o Assistente desliga o uso por inteligência artificial, e o agente fica sem ferramentas. A concessão continua, à vista em Ajustes.
- **Limite.** 30 chamadas por minuto e 1.000 por dia, por agente e por conta, em janelas fixas em UTC, contadas no banco. Valem listar e chamar ferramenta; a recusada não conta. A resposta é 429 com `retry-after`.
- **Transporte.** Streamable HTTP sem estado, só `POST`, com `initialize`, `ping`, `tools/list` e `tools/call`, escrito à mão. Sem credencial, todo método responde 401 e aponta os metadados de `/api/mcp`. O SDK de MCP listado na arquitetura não está instalado; trocar por ele muda só `packages/servidor/agentes.ts`.
- **Recurso.** O único recurso é `/api/mcp`. O parâmetro `resource` é conferido e retirado antes da biblioteca de login, que não o conhece; o que prende o acesso ao MCP é a regra acima.

**Motivo.** Reaproveitar a autorização, os aparelhos, as consultas e a porta das propostas deixa o servidor MCP sem regra própria de dado, de titular ou de confirmação.

**Limites conhecidos.**

- Não houve ensaio com um cliente MCP de verdade. Falta conferir a descoberta, o retorno local de cada um e o `client_id` já cadastrado no Claude Code e no Codex.
- Dois computadores com o mesmo agente dividem o aparelho: revogar corta os dois.
- Depois de senha nova, o aviso já criado na central só sai quando ela se atualizar, e a operação externa que a pessoa já tinha aberto continua na janela dela, à espera do clique.
- A leitura do agente fica registrada como a consulta, sem o nome do cliente.
