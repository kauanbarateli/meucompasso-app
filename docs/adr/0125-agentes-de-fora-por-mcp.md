# Agentes de fora por MCP

**Contexto.** A pessoa quer que o Claude Code ou o Codex consulte o que ela tem e proponha mudanças, com o que ela marcar, e quer cortar o acesso quando quiser (MC26-01). O agente leva dados para fora do serviço, e texto lido por ele pode tentar mandar nele.

**Decisão.**

- **Autorização.** A mesma dos aplicativos ([ADR 0019](0019-autorizacao-unica-de-clientes.md)). Há dois clientes fixos, `agente-claude-code` e `agente-codex`, cadastrados por migração, com PKCE e retorno no próprio computador. O cadastro aberto continua desligado. A pessoa marca, no aceite, o que o agente pode ver e propor; nada vem marcado.
- **O acesso só abre o MCP.** O token de um agente não vale em `/api/v1`, nas páginas nem nas rotas de conta: a identidade só o reconhece quando quem pergunta é o servidor MCP, e este não aceita outro.
- **Um aparelho por agente.** O agente entra em `identity.device`, um por conta, sem pedir dados de instalação. Último uso, vencimento sem contato, troca de senha e revogação são os dos aparelhos.
- **Ferramentas.** A de consulta é uma consulta que o módulo dono declarou (`ferramentas`), feita pelo mesmo caminho da API com a sessão do agente: capacidade, aceite, módulo desligado e titular são conferidos onde sempre foram. Só consulta delegável entra; a reservada ao aplicativo não se declara. A de propor vem da porta das ações propostas (ADR 0127), só das ações que dizem qual capacidade de agente exigem. Não há ferramenta que confirme.
- **Revogação.** Na mesma transação em que o acesso é cortado, saem as propostas pendentes daquele agente. A Conta não conhece o Assistente: quem monta diz o que sai junto.
- **Assistente desligado.** Quem desliga o Assistente desliga o uso por inteligência artificial, e o agente fica sem ferramentas. A concessão continua, à vista em Ajustes.
- **Limite.** 30 chamadas por minuto e 1.000 por dia, por agente e por conta, em janelas fixas em UTC, contadas no banco. Valem listar e chamar ferramenta; a recusada não conta. A resposta é 429 com `retry-after`.
- **Transporte.** Streamable HTTP sem estado, só `POST`, com `initialize`, `ping`, `tools/list` e `tools/call`, escrito à mão. O SDK de MCP listado na arquitetura não está instalado; trocar por ele muda só `packages/servidor/agentes.ts`.
- **Recurso.** O único recurso é `/api/mcp`. O parâmetro `resource` é conferido e retirado antes da biblioteca de login, que não o conhece; o que prende o acesso ao MCP é a regra acima.

**Motivo.** Reaproveitar a autorização, os aparelhos, as consultas e a porta das propostas deixa o servidor MCP sem regra própria de dado, de titular ou de confirmação.

**Limites conhecidos.**

- Não houve ensaio com um cliente MCP de verdade. Falta conferir a descoberta, o retorno local de cada um e o `client_id` já cadastrado no Claude Code e no Codex.
- Dois computadores com o mesmo agente dividem o aparelho: revogar corta os dois.
- A troca de senha encerra o agente, mas não cancela o que ele propôs; sem clique, nada acontece.
- O registro de operação leva a consulta e o canal, não o nome do cliente.
