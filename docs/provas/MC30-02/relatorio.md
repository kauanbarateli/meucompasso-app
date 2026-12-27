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

A prova “nenhuma leitura privada abre o que é da outra conta” agora percorre o POST da rota de privadas e compara também o corpo com o de um identificador inexistente. Ela continua dependente da validade das entradas sintéticas geradas; a execução no GitHub e a confirmação das entradas válidas faltam.

`confirmacao-email.banco.test.ts`, “%s não usa a conta de outra sessão”, acrescenta pedidos reais às rotas de reenvio de confirmação, troca de e-mail e troca de senha, comparando o cabeçalho de B com um id inexistente e a identidade de B antes e depois. Provas novas ainda não executadas; a confirmação por código continua coberta pelo caso existente citado acima.

`conexoes/autorizacao.banco.test.ts`, “a rota de retorno não consome o estado de outra conta”, acrescenta GET pela rota real: sessão de A usa o estado de B ou um estado inexistente, e a comparação inclui resposta, linha de pedido e conclusão posterior pelo titular. Prova nova, ainda não executada.

`conexoes/drive-seletor.banco.test.ts`, “as rotas do seletor não usam conexão nem estado de outra conta”, acrescenta POST e GET dos manipuladores reais, compara com ids e estados inexistentes e confirma que a pessoa dona ainda conclui a seleção. Prova nova, ainda não executada.

`clickup-avisos.banco.test.ts`, “isola canais e não aceita a assinatura da outra conta”, passa agora pela rota real do webhook: assinatura de A para o canal de B ou canal inexistente recebe a mesma recusa; o estado de B fica igual e o canal legítimo de A recebe o evento. Alteração ainda não executada.

`apps/mac/tests/recebimento.banco.test.ts`, “a carga e o diário obedecem a conta, a capacidade e a situação do aparelho”, passa a comparar pela rota real de sincronização o cursor de A e um cursor ausente com token de B; a fotografia de tarefas de A permanece igual. Alteração ainda não executada.

`previa-extrato.banco.test.ts`, “confere no serviço, sem gravar nem revelar a conta para outra pessoa”, agora passa pelo POST da rota real, com controle positivo da conta dona e comparação de conta alheia com ausente; também compara a conta bancária dona antes e depois. Alteração ainda não executada.

`rascunho.banco.test.ts`, “a rota não entrega nem altera a chave de outra conta”, acrescenta POST real com sessão de outra pessoa e id do titular ou inexistente, comparando respostas e o registro do titular. Prova nova, ainda não executada.

`cancelamento-aviso.banco.test.ts`, “um clique desliga apenas o e-mail de quem recebeu o código”, percorre GET e POST reais com duas contas e verifica que só a preferência autorizada muda. O código recebido por e-mail é a autorização dessa rota, independentemente do cookie; tratá-lo como identificador público de conta e esperar recusa com outra sessão seria uma expectativa incorreta. “recusa corpo grande e código inválido antes de ler o corpo” cobre a recusa de código inválido.

`apps/mac/App/Tests/CascaTests/CascaTests.swift`, “testRespostaAtrasadaNaoChegaAJanelaDescartada”, passa a enviar também consulta em lote, privada e envio privado com identificador sintético durante a troca da janela; exige que todos entrem em voo e que suas respostas sejam recusadas após o descarte. A prova usa serviço simulado e não substitui a comparação de recursos entre contas no serviço. Alteração ainda não executada.

`conexoes/eventos-google.banco.test.ts`, “uma conta revogada para de consultar enquanto a outra continua”, agora consulta os eventos após a detecção: a conexão revogada não devolve sua cópia e a outra continua a ler o evento atualizado. Alteração ainda não executada; a revogação na origem só é conhecida depois de detectada pela visita existente.

`clickup-busca.banco.test.ts`, “a conta de A não aparece para B”, agora passa pela rota real de consulta externa: A abre sua tarefa, B recebe resposta equivalente à de tarefa ausente e a conexão de A é preservada. O caso existente “acesso retirado da conta pede para reconectar, sem dizer que a tarefa sumiu” prova a consulta seguinte à revogação do ClickUp simulado. Alteração de rota ainda não executada.

## Revogações, fornecedores e prazos: referências conferidas

| Revogação | Pedido e prova | Prazo no código e limite da evidência |
|---|---|---|
| Sessão web | `sessao.banco.test.ts`, “sair revoga o cookie anterior no próximo pedido e preserva a outra sessão” | A saída invalida a sessão; validade sem uso de 30 dias em `packages/servidor/identidade.ts:315`. Registro vencido: `packages/servidor/inventario.ts:21` calcula até 3 dias de limpeza. Caso novo não executado. |
| Aparelho Mac | `packages/servidor/tests/aparelhos.banco.test.ts`, “o Mac renova depois de a pessoa sair do navegador, e encerrar o aparelho o recusa na hora” | O acesso e a renovação são recusados depois de encerrar; a regra de 30 dias sem uso está em `packages/servidor/identidade.ts:369`. |
| Timbro | `pareamento-timbro.banco.test.ts`, “isola a autorização por conta e revoga o aparelho mesmo no meio do envio” | Envio em curso e próximo GET com acesso encerrado recebem 401. A autorização usa o aparelho; o mesmo prazo de inatividade está em `packages/servidor/identidade.ts:369`. |
| Agente | `agentes.banco.test.ts`, “a proposta espera a pessoa, e revogar a cancela e corta o acesso” | Próximo `tools/list` recebe 401. Propostas e histórico têm cortes de 30 e 90 dias em `packages/servidor/lib/operacoes-regras.ts:34`, acrescidos da folga calculada por `packages/servidor/lib/limites.ts:42`. Esses prazos não são validade do token. |
| Google | `conexoes/eventos-google.banco.test.ts`, “uma conta revogada para de consultar enquanto a outra continua” | Depois da detecção, a próxima consulta da cópia não entrega eventos. O inventário de calendários em `modules/conexoes/lib/inventario.ts:154` descreve remoção de nomes após 30 dias sem autorização; a alteração da prova ainda não foi executada. |
| ClickUp | `clickup-busca.banco.test.ts`, “acesso retirado da conta pede para reconectar, sem dizer que a tarefa sumiu” | A consulta seguinte informa reconexão e não entrega a tarefa. `modules/conexoes/lib/inventario.ts:66` descreve permissões até remoção ou mudança informada pelo serviço; não define prazo de retenção interno do fornecedor. |

`FORNECEDORES` em `apps/web/servidor/fornecedores.ts` lista Vercel, Neon, armazenamento privado, Google e ClickUp como previstos. `fornecedores.test.ts`, “todo conector e todo endereço externo liberado tem um fornecedor”, verifica conectores e CSP; `textos.test.ts`, “nomeia todo fornecedor, com papel, país e o que recebe, e nada além deles”, compara a lista com a política. `textos.test.ts`, “promete o prazo que a limpeza cumpre, e não o que ela usa de corte”, confere 33, 93 e 3 dias derivados de `packages/servidor/lib/limites.ts:22` e `packages/servidor/inventario.ts:15`. Essas provas não estabelecem as políticas de retenção internas de cada fornecedor nem garantem prazo de limpeza se o processo diário não executar; essa correspondência segue pendente.

A tabela da ponte foi corrigida: abrir Aceite, Agenda, Drive ou cadastro também devolve situação de entrada, por isso toca estado de conta mesmo usando endereço fixo. As linhas de entrada, alertas, envio privado e início de envio citam os casos nativos encontrados. Cada referência cobre apenas o cenário nomeado; os demais cenários por ação continuam pendentes.

`rotas-publicas-mc30.test.ts` compara pedidos reais com dois marcadores de sessão para os caminhos inexistentes da API, saúde, sonda, operação fechada, diagnóstico desligado e metadados públicos de recurso MCP. A resposta não deve mudar nem repetir os marcadores. Saúde do banco é chamada sem a credencial própria da operação; o cenário autorizado segue a prova de operação. Prova nova, ainda não executada.

`acesso-cruzado.banco.test.ts`, “consultas de fora e consultas pelo corpo não revelam a outra conta pela API”, agora passa pelos métodos GET ou POST da rota real de consultas. A prova bloqueia transporte externo e registra entradas sintéticas inválidas; isso não demonstra provedores reais nem consultas cuja entrada não foi aceita. Alteração ainda não executada.

`CascaTests.swift`, “testRespostasDaEntradaConferemAConta”, agora inclui abrir Drive, Agenda e cadastro, em ambas as direções de troca e na mesma conta, além dos quatro pedidos anteriores. A tabela do contrato aponta o caso para cada um; alteração ainda não executada.

`oauth.banco.test.ts`, “publica os metadados de autorização na rota oauth”, agora percorre também `/.well-known/oauth-authorization-server/oauth` com duas sessões e compara o documento público com o original. A rota de autorização dinâmica tem dados de sessão e continua coberta separadamente pelo caso “no aceite, usar outra conta sai do navegador e volta à entrada do mesmo pedido”. Alteração ainda não executada.

`DriveNoMacTests.swift`, “testTrocaDescartaIdentificadoresDeSelecaoETransferencia”, compara iniciar, repetir, consultar e cancelar com identificadores da geração anterior ou ausentes após invalidar o Drive. A prova exercita o objeto nativo após a invalidação; o caso em voo e a ligação com uma troca real de sessão seguem separados. Prova nova, ainda não executada.

`trabalhos.banco.test.ts`, “pedido sem o segredo não chega ao banco, qualquer que seja a sessão”, compara a rota real do agendador com as sessões de A, B e nenhuma sessão: sem a credencial de operação todas recebem 401 e não há consulta ao banco. Alteração ainda não executada.

`ImagemNoDriveTests.swift`, “testTrocaDeContaInvalidaAImagemEONovoTitularNaoPodeRecortar”, compara agora recorte e descarte da seleção antiga com id inexistente depois de invalidar a imagem. As duas linhas do inventário referenciam o caso. Alteração ainda não executada.

`senha.banco.test.ts`, “o link de recuperação autoriza só sua conta mesmo com outra sessão aberta”, percorre as rotas reais de conferência e nova senha com o link de B e a sessão de A. O link é a credencial de recuperação: deve permitir a mudança de B e deixar válidos a senha e a sessão de A; depois de usado, não vale mais. Prova nova, ainda não executada.

`acesso-cruzado.banco.test.ts`, “nenhum comando lê nem altera o registro da outra conta, mesmo com o identificador”, passa agora os comandos declarados pelo POST real da rota. Como antes, entradas sintéticas nem sempre reproduzem todos os requisitos de uma operação; a mudança de transporte não prova que cada entrada foi aceita. Alteração ainda não executada.

`acesso-cruzado.banco.test.ts`, “nenhuma consulta, pela rota ou por dentro, mostra algo da outra conta”, passa o percurso GET declarado pelas consultas ao manipulador real. As consultas só do aplicativo, com entrada inválida ou dependentes de provedor mantêm os limites específicos já registrados. Alteração ainda não executada.

`CopiaNoMacTests.swift`, “testPedidosDaCopiaDaTelaAnteriorNaoPassamDepoisDaTroca”, compara a tela anterior com a conta ativa trocada para leitura, recuperação, três pedidos do motor e gravação de capa, e confere que a cópia e a pendência anteriores permanecem. O caso cobre a recusa depois da troca, não a troca em voo de cada ação. Prova nova, ainda não executada.

A prova nativa `ClienteComAcessoTests.swift`, “testConsultaEnvioEPrivadaEmVooNaoChegamDepoisDaTrocaDeConta”, passa a incluir a prévia de extrato com id sintético e resposta retida durante a troca. A tabela da ponte cita o caso. Alteração ainda não executada.

O inventário da ponte também passou a conferir cada ação declarada nos tipos com `action`: ação nova sem linha derruba a conferência. A tabela de ações descreve o que cada uma faz; ela não afirma que todas tenham prova A/B ou que algum teste tenha passado.

A tabela de rotas corrige a classificação de `/api/operacao/diagnostico`: quando ativo, ele recebe eventos permitidos sem credencial operacional. `diagnostico-rota-mc30.test.ts`, “diagnóstico ativo não associa evento à sessão que o enviou”, exercita a rota real com o recebedor sintético, compara duas sessões e confere os registros sem os marcadores. Prova nova, ainda não executada.

`timbro.banco.test.ts`, “o envio Timbro não usa autorização de outra conta”, acrescenta PUT real de transcrição com token de B e publicação de A ou id ausente, comparando a recusa e preservando a publicação de A. Prova nova, ainda não executada.

`IsolamentoDaCopiaTests.swift`, “testPaginaEmVooDaContaAnteriorNaoChegaDepoisDaTroca”, segura uma página sintética durante a troca nas duas direções, exige recusa e confere cursor, tarefas e pendência da conta anterior. Prova nova, ainda não executada.
