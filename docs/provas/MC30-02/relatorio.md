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
