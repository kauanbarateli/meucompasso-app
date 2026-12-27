# MC30-02 — situação da prova de escopo completo

Base desta segunda parte: `junta/leva-369`. A primeira parte teve 130 testes certos e uma queda de texto no GitHub, segundo o resultado recebido. Os novos testes desta parte e as medições ainda não foram executados. Nenhuma linha da matriz significa que o teste passou. A prova e a carga devem rodar na infraestrutura de integração com dados sintéticos.

## Inventário e limites

`apps/web/tests/inventario-mc30-02.test.ts` confere as listas técnicas de tabelas, comandos, consultas, operações privadas, rotas e pedidos da ponte. `acesso-cruzado.banco.test.ts` emite objetos JSON `mc30-02` por módulo com tabelas e consultas sem massa válida; a relação conservadora das rotas sem prova A/B aparece em `servico`. Quando uma lista não cabe em uma linha curta, o mesmo módulo sai em mais de uma linha. As linhas identificam lacunas, não resultados aprovados. Tabelas pessoais sem `owner_id` acessível pelo catálogo também ficam indicadas como sem massa nessa apuração. O banco e as consultas ainda exigem execução no GitHub.

A prova de acesso cruzado foi ampliada para leitura, alteração e exclusão por titular nas tabelas com amostra, consultas com corpo e de fora, e todos os identificadores disponíveis nas operações privadas e ferramentas. As consultas genéricas usam a montagem declarativa: provedores configurados, permissões específicas, parâmetros que o gerador não consegue preencher e identificadores aninhados precisam de provas próprias. A comparação dos identificadores não prova que todos os caminhos de todas as rotas e da ponte foram exercitados. A matriz não substitui essa conferência. A exportação agora também compara o download da parte de A por B com uma parte inexistente.

## Critérios do ticket original

| Critério | Estado | Evidência ou pendência |
|---|---|---|
| Nenhuma rota devolve dado de outra conta | Não passou: ainda sem prova integral | `acesso-cruzado.banco.test.ts`, `privadas.banco.test.ts` e casos por módulo. Falta fechar as entradas e tabelas sem massa, configurações reais de provedores simulados e a correspondência de cada rota e pedido da ponte com uma prova A/B. |
| Cada provedor fora, funções próprias dentro da meta | Não passou: meta não medida | `provedor-fora.banco.test.ts` exercita provedores um por vez; o novo caso força Google e ClickUp ao mesmo tempo e confere chamadas de ambos. A execução e a latência sob carga ainda faltam. |
| Primeiro bloco útil em até 2 segundos no p95 com 25 pessoas e perfil completo | Não passou: não medido | `infra/carga/README.md` descreve perfil e medida mais limitados; não demonstram primeiro bloco útil do perfil completo. Preparar e executar a carga requerida. |
| Exclusão de conta com todos os módulos e restauração sem retorno | Não passou: prova integral ausente | `eliminacao-da-conta.banco.test.ts` ganhou prova da exclusão real com exemplares e comparação da conta B; `infra/recuperacao/tests/banco.banco.test.ts` ganhou prova de restauração com exemplares, arquivo e agenda e exclusão anotada. Falta executá-las, unir as duas etapas num único percurso e completar as tabelas sem massa. |
| Cofre aberto sem texto, título ou valor em busca, assistente, exportação ou registros | Não passou: prova conjunta ausente | O roteiro `apps/web/roteiro/cofre-regressao.ts` cobre a tela e itens sintéticos com serviço simulado; o Maestro informa quatro leituras do Opus. A evidência desta execução e o percurso integrado de busca, assistente, agente, exportação e registros ainda precisam ser vinculados aos respectivos resultados. |
| Permissões revogadas durante trabalho impedem resultado | Não passou: cobertura integral não demonstrada | `copia-drive.banco.test.ts` cobre retirada durante cópia; `conexoes/eventos-google.banco.test.ts` durante atualização da Agenda; `assistente.banco.test.ts` e `pergunta-livre-sonda.banco.test.ts` durante resposta do assistente. Falta confirmar a cobertura dos demais trabalhos e provedores. |

A avaliação externa depende do responsável e não foi contratada nem executada.

O responsável precisa decidir se autoriza e qual orçamento destina à avaliação.

Se autorizar, precisa contratar uma pessoa especialista independente e definir escopo e condições do ensaio.

## Pedidos adicionais da tarefa final

- Falhas: existem testes específicos de comando, envio, fila e exclusão; foi acrescentada interrupção de consulta depois da leitura, com repetição e comparação do estado. Ainda falta relacionar cada etapa e retomada a uma prova executada, inclusive restauração e efeitos fora do banco.
- Diagnósticos: a nova prova usa título, texto, nome, endereço e valor sintéticos e procura os marcadores nos registros. Não é prova de todos os campos de todos os módulos novos.
- Exportação e exclusão: o inventário e testes existentes ajudam a detectar lacunas; não há demonstração executada de cobertura de todos os dados e arquivos na exclusão seguida de restauração.
- Textos: o rascunho passa a mencionar projetos e estudos na cópia local e corrige a descrição do ClickUp e da escrita simulada. O texto agora distingue explicitamente as ações que só usam simulador; `textos.test.ts` compara o inventário e os fornecedores, mas a revisão exaustiva dos prazos contra todas as implementações ainda precisa ser concluída.
- Nenhum resultado de bateria, tipo, compilação, navegador, banco ou carga foi obtido nesta máquina para este ticket. O GitHub deve registrar o resultado de cada teste e preservar as linhas JSON `mc30-02`. A carga de 25 pessoas é responsabilidade do Trilho em ENSAIOS-FINAIS.

## Terceira parte — resultado recebido e novas provas

O Maestro informou 295 testes certos e quatro quedas da segunda parte. A restauração ficou com o Trilho. A prova nova de exclusão da segunda parte semeava `identity.jwks` no ambiente compartilhado com os casos de aparelho: a linha sintética contém texto que não é JSON, enquanto o emissor OAuth procura a chave global e interpreta os campos como JSON. Ela também avançava o relógio compartilhado. O novo isolamento usa outro banco e outro relógio e os fecha ao fim, inclusive em falha. Esse mecanismo explica os 500 de assinatura; a confirmação depende da execução no GitHub.

A lista estática de rotas foi feita em uma árvore com mais arquivos que a fotografia usada na prova. A conferência exige classificação de toda rota presente, sem exigir que arquivos ausentes existam em todas as fotografias. As rotas `.well-known` têm padrão explícito de descoberta. A lista de pendentes continua sendo lacuna, não aprovação A/B.

A massa compartilhada ganhou entradas para as nove consultas informadas e para `connection_account_deletions`. A prova confere se os contratos aceitam as entradas, e a bateria usa essas mesmas entradas ao comparar A, B e identificadores inexistentes. Foram acrescentados casos de isolamento para leitura em lote de tarefa, leitura de transcrição e o motor do Mac tentando editar tarefa de outra conta. Ainda falta a prova específica da ponte nativa por pedido e a classificação com evidência A/B das demais rotas. Nenhuma das alterações desta parte foi executada localmente.

## Quarta parte — evidência e limites

Base `junta/leva-443`. O Maestro informou matriz de tabelas e consultas sem lacunas, restauração com todos os módulos aprovada na leva-402 e Cofre aprovado e verde. A prova nova desta parte não foi executada neste computador; o resultado no GitHub ainda não é conhecido.

| Superfície | Como a prova monta o pedido | Evidência e limite |
|---|---|---|
| `/api/v1/consultas/[nome]` | GET `detalheDaTarefa` com id de A, depois id ausente, com a sessão de B | `acesso-cruzado.banco.test.ts`: A enxerga o título, B recebe a mesma resposta para ausente, e as linhas de A não mudam. Prova escrita, ainda não executada. |
| `/api/v1/lote-de-consultas` | POST com a mesma consulta e ids no lote | O mesmo caso percorre a rota real, compara respostas e preserva A. Prova escrita, ainda não executada. |
| Outras rotas | Dependem do endereço, método, permissão e massa próprios | `inventario-mc30-02.test.ts` lista as rotas ainda sem prova específica e exige classificação das novas. A recusa sem sessão de `privadas.banco.test.ts` não substitui A/B. |
| Ponte Mac | Pedidos de cópia, com troca de titular durante o recebimento | `IsolamentoDaCopiaTests.swift` prova recusa da resposta atrasada e preservação da cópia; não cobre todos os pedidos de `contracts/ponte-mac`. |

### Revogações e política

| Acesso | Prova encontrada | Limite |
|---|---|---|
| Sessão e aparelho | `packages/servidor/tests/aparelhos.banco.test.ts`, caso “o Mac renova depois de a pessoa sair do navegador, e encerrar o aparelho o recusa na hora”; `sessao-do-aplicativo.banco.test.ts` compara leitura e gravação após revogação | `apps/web/tests/sessao.banco.test.ts` ganhou prova da saída e reutilização do cookie, preservando a outra sessão; prova nova ainda não executada. |
| Timbro | `apps/web/tests/pareamento-timbro.banco.test.ts`, caso “isola a autorização por conta e revoga o aparelho mesmo no meio do envio” | O próximo pedido com o acesso revogado recebe 401; outro acesso da mesma pessoa continua. |
| Agente | `apps/web/tests/agentes.banco.test.ts`, caso “a proposta espera a pessoa, e revogar a cancela e corta o acesso” | O próximo `tools/list` recebe 401. |
| Google | `apps/web/tests/conexoes/eventos-google.banco.test.ts`, caso “uma conta revogada para de consultar enquanto a outra continua”; `calendarios-google.banco.test.ts` prova que desconectar impede publicação atrasada | O primeiro caso observa o trabalho seguinte e a situação da conexão; não é uma prova de toda operação Google. |
| ClickUp | `apps/web/tests/conexoes/dados.banco.test.ts`, caso “consulta e publicação de conteúdo respeitam permissão, geração e revogação” | Depois de a revogação ser detectada, a geração é recusada e a publicação não acontece; falta vincular cada rota externa. |

`fornecedores.test.ts` confronta conectores e endereços liberados com `FORNECEDORES`; `textos.test.ts` confronta fornecedores, inventário e `PRAZOS_CUMPRIDOS` com a política. `packages/servidor/tests/limpeza.banco.test.ts` e `limpeza-identidade.banco.test.ts` exercitam limpeza no banco. Essas comparações não demonstram, sozinhas, prazos praticados por terceiros nem todas as rotinas de retenção.

Ainda faltam as provas A/B das demais rotas, por pedido da ponte e a verificação integral de revogação e retenção; portanto não é possível afirmar que só resta a avaliação externa. O teste externo depende de decisão e contratação pelo responsável, com escopo e condições definidos antes da execução.

## Quinta parte — ponte, primeira entrega parcial

`apps/mac/tests/inventario-ponte-mc30.test.ts` classifica cada tipo presente no esquema e falha se um tipo novo não tiver linha. As referências nessa tabela são verificadas contra os arquivos e nomes dos casos; uma referência indica apenas o cenário descrito pelo caso, não a aprovação de todas as ações daquele tipo. A lista de ações dentro de `copia`, `alertas`, `saida`, `atualizacao` e `widget` também precisa de correspondência individual.

Os novos casos nativos em `ClienteComAcessoTests.swift` e `LoteComAcessoTests.swift` enviam um identificador sintético da outra conta e seguram a resposta do serviço simulado durante a troca; verificam que ela não chega à tela antiga. Esses casos testam a barreira da resposta, não que o serviço real recusa a consulta ou que o estado da outra conta permaneça intacto. Ainda faltam as provas por tipo e ação que não têm caso específico, incluindo a comparação com identificador inexistente e a persistência da conta B. Não foram executados aqui.

## Quinta parte — rotas, entrega parcial

`classificacao-rotas-mc30.test.ts` agrupa cada rota existente segundo os dados e a forma prevista do pedido e detecta rota nova sem classificação. A tabela é um plano de prova: não executa por si os pedidos. A prova de `acesso-cruzado.banco.test.ts` para leitura e finalização de arquivo agora chama a rota real, mantém o armazenamento simulado, compara a resposta a um identificador ausente e confere que os registros da outra conta não mudaram. Ainda não executada. Faltam pedidos específicos para as demais rotas, métodos e estados listados no plano; não foram considerados dispensados só por envolverem sessão ou autorização.

### Rotas: identidade

- `novo-aceite.banco.test.ts`, caso “%s não age sobre outra conta informada no formulário”: as rotas reais `/api/aceite` e `/api/sair` recebem a sessão de A com conta de B e com identificador inexistente; as respostas e o estado dos aceites e sessões são comparados. Novo, ainda não executado.
- `pedido-de-exclusao.banco.test.ts`, caso “a rota de exclusão %s não age sobre a conta de outra sessão”: POST e DELETE de `/api/exclusao` recebem sessão de A e o cabeçalho de B ou de conta inexistente; a prova compara respostas e marcas das duas contas. Novo, ainda não executado.
- `confirmacao-email.banco.test.ts`, “só a sessão titular confirma o link, mesmo em dois cliques”: rota de confirmação com código e sessão de outra pessoa, seguida da confirmação legítima.
- `senha.banco.test.ts`, “recuperação responde igual e separa os links de senha e de endereço pendente” e “entrada recusa e-mail ausente e senha errada com a mesma mensagem”; `cadastro.banco.test.ts`, “e-mail já usado oferece entrar, sem nome, data nem situação”: provas existentes para pedidos públicos por endereço.

Esses casos não demonstram todos os caminhos de identidade da tabela de rotas; em especial, ainda é preciso ligar as rotas restantes a provas de sessão cruzada, código e estado persistido.

### Rotas: arquivos e exportação

- `arquivos.banco.test.ts`, “a conta B recebe a mesma resposta para um arquivo de A e um inexistente”: arquivo PDF real no armazenamento simulado; A abre e B recebe o mesmo 404 para arquivo alheio ou inexistente.
- `acesso-cruzado.banco.test.ts`, “arquivo da outra conta não abre, não se conclui e não se substitui”: exercita GET e finalização pela rota real com o armazenamento simulado, compara com ausente e preserva as linhas da conta dona. Alteração anterior ainda não executada.
- `exportacao-aceite.banco.test.ts`, “entrega a cópia com aceite pendente e mantém as demais consultas bloqueadas”: o download de parte alheia e o de uma parte inexistente agora passam pelo GET da rota real; também compara o estado da exportação dona antes e depois. Alteração nova ainda não executada.

As demais operações de envio, partes e recuperação precisam de correspondência específica; os exemplos citados não demonstram todos os caminhos da família.

### Rotas: comandos e consultas

- `acesso-cruzado.banco.test.ts`, “a rota de comando não altera tarefa alheia nem distingue id ausente”: POST real de edição com sessão de B, id de A ou inexistente, compara resposta e todas as linhas semeadas de A. Novo, ainda não executado.
- No mesmo arquivo, “as rotas de consulta e lote não revelam tarefa de outra conta” percorre GET da consulta e POST do lote, com controle positivo do titular, comparação a id inexistente e preservação da outra conta. “nenhuma consulta, pela rota ou por dentro, mostra algo da outra conta” e “nenhum comando lê nem altera o registro da outra conta, mesmo com o identificador” percorrem as declarações dos módulos pela API sintética.
- A cobertura genérica e os exemplos nas rotas não equivalem a prova individual de toda operação privada, sincronização, chave de rascunho e prévia de extrato. Esses caminhos permanecem pendentes.

### Rotas: conexões

- `conexoes/autorizacao.banco.test.ts`, “a rota não autoriza reconexão alheia nem distingue id inexistente”: POST real de autorização com sessão de A e conexão de B ou id ausente; compara respostas e conexão de B. Novo, ainda não executado.
- No mesmo arquivo, “não vale com outra conta aberta, nem em outra sessão, nem em outro serviço” prova o retorno de autorização contra estado da outra pessoa e confirma que a tentativa alheia não consome o pedido legítimo; “estado inventado ou ausente não vale” cobre estados ausentes pelo serviço.
- `conexoes/drive-seletor.banco.test.ts`, “state é resumido, pertence à sessão e vale uma vez; seleção de outra conta não é aceita”: retorno com sessão alheia não grava e a sessão dona consegue concluir. As provas de retorno usam as portas de serviço simuladas; falta vinculá-las aos manipuladores de rota e comparar cada resposta com estado inexistente.

### Rotas: Timbro

- `timbro.banco.test.ts`, “a rota Timbro %s trata publicação alheia como inexistente e preserva a dona”: GET e DELETE na rota real, com token de B e publicação de A ou id ausente; compara código e corpo sem o identificador do pedido e preserva as publicações de A. Novo, ainda não executado.
- No mesmo arquivo, “isola a publicação por conta e cliente, inclusive na tentativa de autorizar” cobre GET, DELETE e autorização cruzada na API de Timbro; “retirar exige a capacidade própria, e não alcança a reunião de outra conta” cobre retirada.
- `pareamento-timbro.banco.test.ts`, “isola a autorização por conta e revoga o aparelho mesmo no meio do envio”: prova revogação no envio e o próximo pedido com token antigo. A rota genérica também recebe outros caminhos e estes ainda precisam de correspondência específica.

### Rotas: agentes

- `agentes.banco.test.ts`, “a rota MCP não abre tarefa de outra conta nem distingue id ausente”: POST real para `tarefas_abrir`, com controle positivo do agente titular, comparação do outro agente com id inexistente e fotografia das tarefas da conta dona. Novo, ainda não executado.
- `acesso-cruzado.banco.test.ts`, “o agente de B não acha nada de A, em nenhuma ferramenta”: percorre as ferramentas declaradas com dados sintéticos e verifica que a conta A não muda. A prova usa o servidor MCP em processo e não equipara todas as respostas a identificador ausente.
- `agentes.banco.test.ts`, “a proposta espera a pessoa, e revogar a cancela e corta o acesso”: após revogar, o pedido seguinte recebe 401. Faltam provas específicas do webhook de ClickUp, de todos os métodos do MCP e das ferramentas sem entrada sintética válida.
