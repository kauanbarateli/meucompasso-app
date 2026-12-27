# MC30-02 — situação da prova de escopo completo

Base: `junta/leva-352`. Esta é a situação apurada por leitura e construção; os testes novos e as medições ainda não foram executados. Nenhuma linha da matriz significa que o teste passou. A prova e a carga devem rodar na infraestrutura de integração com dados sintéticos.

## Inventário e limites

`apps/web/tests/inventario-mc30-02.test.ts` emite `MC30-02-MATRIZ`, com nomes técnicos das tabelas declaradas, comandos, consultas, operações privadas, rotas e pedidos da ponte encontrados na base. A etiqueta de cada linha indica uma prova ou a necessidade de revisão, não o resultado. `exportacao-aceite.banco.test.ts` confronta o inventário do serviço com as tabelas e colunas do banco; os demais módulos têm suas próprias declarações. A saída da prova de banco registra em `MC30-02 tabelas sem amostra` as tabelas com titular que não foram povoadas e em `MC30-02 consultas sem entrada sintética válida` as consultas que não puderam ser exercitadas. Essas linhas precisam de massa e caso próprios; não contam como cobertas.

A prova de acesso cruzado foi ampliada para leitura, alteração e exclusão por titular nas tabelas com amostra, consultas com corpo e de fora, e todos os identificadores disponíveis nas operações privadas e ferramentas. As consultas genéricas usam a montagem declarativa: provedores configurados, permissões específicas, parâmetros que o gerador não consegue preencher e identificadores aninhados precisam de provas próprias. A comparação dos identificadores não prova que todos os caminhos de todas as rotas e da ponte foram exercitados. A matriz não substitui essa conferência. A exportação agora também compara o download da parte de A por B com uma parte inexistente.

## Critérios do ticket original

| Critério | Estado | Evidência ou pendência |
|---|---|---|
| Nenhuma rota devolve dado de outra conta | Não passou: ainda sem prova integral | `acesso-cruzado.banco.test.ts`, `privadas.banco.test.ts` e casos por módulo. Falta fechar as entradas e tabelas sem massa, configurações reais de provedores simulados e a correspondência de cada rota e pedido da ponte com uma prova A/B. |
| Cada provedor fora, funções próprias dentro da meta | Não passou: meta não medida | `provedor-fora.banco.test.ts` exercita provedores um por vez; o novo caso força Google e ClickUp ao mesmo tempo e confere chamadas de ambos. A execução e a latência sob carga ainda faltam. |
| Primeiro bloco útil em até 2 segundos no p95 com 25 pessoas e perfil completo | Não passou: não medido | `infra/carga/README.md` descreve perfil e medida mais limitados; não demonstram primeiro bloco útil do perfil completo. Preparar e executar a carga requerida. |
| Exclusão de conta com todos os módulos e restauração sem retorno | Não passou: prova integral ausente | `eliminacao-da-conta.banco.test.ts` cobre retomada e isolamento, e `infra/recuperacao/tests/banco.banco.test.ts` cobre exclusão e restauração com massa limitada. Falta o ensaio com todos os módulos e arquivos preenchidos. |
| Cofre aberto sem texto, título ou valor em busca, assistente, exportação ou registros | Não passou: prova conjunta ausente | Existem testes isolados de registro e isolamento do Cofre, mas falta o percurso integrado com item sintético aberto, busca, assistente, agente, exportação e registros. |
| Permissões revogadas durante trabalho impedem resultado | Não passou: cobertura integral não demonstrada | `copia-drive.banco.test.ts` cobre revogação durante a cópia; conferir e completar cada tipo de trabalho e provedor com revogação durante a execução. |

A avaliação externa por pessoa de fora depende do responsável e de aprovação de gasto. Não foi contratada nem executada.

## Pedidos adicionais da tarefa final

- Falhas: existem testes específicos de comando, envio, fila e exclusão; foi acrescentada interrupção de consulta depois da leitura, com repetição e comparação do estado. Ainda falta relacionar cada etapa e retomada a uma prova executada, inclusive restauração e efeitos fora do banco.
- Diagnósticos: a nova prova usa título, texto, nome, endereço e valor sintéticos e procura os marcadores nos registros. Não é prova de todos os campos de todos os módulos novos.
- Exportação e exclusão: o inventário e testes existentes ajudam a detectar lacunas; não há demonstração executada de cobertura de todos os dados e arquivos na exclusão seguida de restauração.
- Textos: o rascunho passa a mencionar projetos e estudos na cópia local e corrige a descrição do ClickUp e da escrita simulada. A revisão exaustiva de fornecedores e prazos ainda precisa ser concluída contra todas as implementações.
- Nenhum resultado de bateria, tipo, compilação, navegador, banco ou carga foi obtido nesta máquina para este ticket. O GitHub deve registrar o resultado de cada teste e preservar a saída das duas listas de lacunas.
