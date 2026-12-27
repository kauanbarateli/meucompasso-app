# PR-05 · Recuperar banco e arquivos em até 60 minutos

Os cinco ensaios de `8762815` usaram Postgres 18 local (512 MB por contêiner) e armazenamento S3 simulado. O banco e os arquivos recuperaram juntos o ponto das 13h na falha simulada das 14h. Com a rotina parada, o ponto de 130 minutos foi recusado até aceitar o atraso.

## Critérios

| Critério | Prova | Resultado |
|---|---|---|
| Um comando executa e limpa o ensaio, restaura e confere | `node infra/recuperacao/ensaio.ts --alvo recuperacao-ensaio --falha <falha>` | Cinco execuções conferidas, incluindo o volume maior |
| Alvo fora do ensaio local é recusado antes de conectar | `infra/recuperacao/tests/alvo.test.ts` | 19 casos passaram |
| Banco e arquivos voltam ao mesmo ponto | Ensaio de perda e comparação tabela por tabela e arquivo por arquivo | Ponto de 60 min. O arquivo confirmado depois do ponto ficou fora |
| Arquivo sem linha e linha sem arquivo por conta | `infra/recuperacao/tests/arquivos.banco.test.ts` | Contagens distintas para A e B. Chaves sem prova de titular ficam em `owner_id: null`. Saída sem nome, chave de arquivo ou conteúdo |
| Troca e truncamento são percebidos | Testes de bytes trocados com o mesmo tamanho, truncamento no destino cifrado e gravação truncada | A base fica fechada quando falta conteúdo atual íntegro |
| Interrupção permite recomeçar sem alterar objetos íntegros | Interrupção na segunda gravação da restauração e na cópia completa antes de publicar o ponto | Nova base reaproveita o primeiro arquivo. Recópia reaproveita o objeto já reposto |
| Exclusões e revogações não reaparecem | Ensaio de perda e testes de conta e objeto excluídos | Linhas removidas antes da reposição. Arquivos excluídos ficam fora |
| Sessões, tokens e códigos caem, e a senha do ponto funciona | Ensaio de perda e teste de acesso depois da volta | Cookie antigo recusado, tabelas de acesso vazias e novo login aceito |
| Roteiro de restauração | [Passo a passo](../../operacao/recuperacao.md), [README](../../../infra/recuperacao/README.md) e [ADR 0032](../../adr/0032-copia-por-chaves-e-ponto-no-destino.md) | Escolha do ponto, retomada e conferência antes de liberar |

## Falhas e duração

As cópias são marcadas 12h00, 12h30 e 13h00 no relógio do ensaio. A leitura usa o mesmo retrato para o banco e a lista de arquivos confirmados. A cobertura é contada a partir das confirmações, com contraprova de transação que confirma fora de ordem na suíte do banco.

| Cenário | Idade do ponto | Perdas (gravações / arquivos) | Arquivos (íntegros / sem conteúdo) | Ambiente novo + restauração | Prova |
|---|---|---|---|---|---|
| Perda do projeto | 60 min | 1 / 1 | 2 / 0 | 1,56 s + 0,31 s = 1,87 s | [JSON](ensaio-perda-do-projeto.json) |
| Arquivo corrompido | 50 min | 1 / 2 | 1 / 1 | 2,18 s + 0,71 s = 2,89 s | [JSON](ensaio-arquivo-corrompido.json) |
| Registro removido por engano | 40 min | 0 / 0 | 3 / 0 | 2,79 s + 0,42 s = 3,21 s | [JSON](ensaio-registro-removido.json) |
| Rotina parada | 130 min | 1 / 1 | 3 / 0 | 1,50 s + 0,36 s = 1,86 s | [JSON](ensaio-rotina-parada.json) |
| Perda do projeto, volume maior | 60 min | 1 / 1 | 2 / 0 | 1,73 s + 4,79 s = 6,52 s | [JSON](ensaio-volume.json) |

No cenário corrompido, o trecho alterado foi recusado. O ponto anterior ainda tinha um arquivo danificado e só abriu com aceitação explícita de uma falta. O outro arquivo perdido foi confirmado depois desse ponto. Na remoção por engano, foi escolhido o ponto das 13h e o conteúdo perdido na origem voltou do destino. Na rotina parada, o ensaio confirmou a recusa sem aceite antes de restaurar com a frase. A volta autorizada ficou fora da meta.

Os tempos da tabela medem criação do ambiente e restauração locais. Falha, detecção, decisão, publicação, rede real e retomada dos clientes ainda precisam de medição. Com pontos a cada 30 min, a idade projetada antes do próximo ponto publicado inclui esses 30 min, o atraso da rotina e a duração da cópia. Um ciclo perdido pode ultrapassar 60 min. O tempo de repor os arquivos ficou por medir. Os três PDFs do ensaio somaram 72 bytes.

## Volume e custo

| Medida em bytes | 3.000 tarefas geradas | 100.000 tarefas geradas |
|---|---:|---:|
| Banco na completa | 3.837.304 | 121.781.475 |
| Banco nos dois trechos | 15.940 | 15.984 |
| Arquivos lidos da origem | 72 | 72 |
| Completa, trechos e arquivos guardados | 186.502 | 5.229.835 |
| Só arquivos guardados | 228 | 228 |

Nos dois volumes, três PDFs pequenos foram confirmados até o ponto. Um quarto foi confirmado depois da última cópia e ficou fora. A saída do banco inclui o dump e as leituras medidas. O tamanho guardado soma apenas os objetos de banco e arquivos registrados nessas três categorias no JSON. A compressão do texto sintético e o lote pequeno de PDFs limitam a extrapolação.

**Medida local da limpeza diária.** Depois da cópia inicial, 30 rodadas simularam 15 dias com expiração de códigos. A regra anterior fez seis completas. Com a lista compartilhada com a restauração, as 30 rodadas seguiram por trecho e somaram 164.796 bytes de saída do banco. Cada um dos quatro trechos vazios levou 4.845 bytes. O teste com uma tabela comum confirmou que remover mais da metade ainda exige uma completa.

**Projeção mensal da saída do banco.** Num mês de 30 dias, quatro a cinco completas semanais de 400 MB levam entre 1,6 e 2,0 GB. Para os trechos, a carga de 100 pessoas com 12 gravações diárias representa 36 mil gravações. Os 368.075 bytes medidos em 420 operações, descontados os 780 bytes do intervalo vazio da mesma prova, projetam cerca de 31,5 MB de mudanças. Com 48 rodadas por dia e 4.845 bytes de base por rodada, somam-se cerca de 7 MB. O cenário fica entre **1,64 e 2,04 GB por mês** diante da premissa de **5 GB de saída por projeto por mês**. [Medida anterior da trilha](trilhas.json)

Com a regra anterior, seis completas extras em 15 dias projetavam 12 no mês, ou **4,8 GB extras**. A regra final fez zero completas pela expiração de códigos no cenário medido. Cada completa por outra causa acrescenta 400 MB nesta projeção. O tráfego real em produção segue por medir. Os arquivos saem do armazenamento privado e a saída deles depende do provedor.

A franquia de computação é de **100 CU-h por projeto por mês**. A rotina deve aproveitar o despertar da fila. Um agendamento separado a cada meia hora acrescentaria até 30 CU-h por mês, com máquina de 0,25 CU e 5 minutos acordada por rodada. [Planos do Neon, consultados em 26/12/2026](https://neon.com/docs/introduction/plans)

No destino, até 11 cópias equivalentes de 400 MB ocupam até 4,4 GB. Se os objetos de arquivo únicos retidos somarem até 1 GB, o total fica em cerca de 5,4 GB mais manifestos e trechos. Nesse cenário, o armazenamento do destino fica em US$ 0/mês no R2 Standard se também ficar dentro de 1 milhão de operações de escrita e listagem e 10 milhões de operações de leitura. A retenção e o uso reais ainda precisam de medição. [Preços do Cloudflare R2, consultados em 26/12/2026](https://developers.cloudflare.com/r2/pricing/)

## Evidência anterior do banco

A comparação anterior ao FN-05 está em [trilhas.json](trilhas.json). No mesmo intervalo movimentado, o slot lógico levou 753 KB e o gatilho por chaves 368 KB. As duas opções capturaram a confirmação fora de ordem. O ponto diário é montado no destino. A prova de cifra sem a chave e a comparação linha a linha estão na suíte da recuperação.

Para a revisão de banco a partir de `26573d1`, o commit `cfb7eae` mudou `copia.ts` e `ponto.ts` para anexar o manifesto no mesmo retrato. Em `exclusoes.ts`, passou a desfazer as referências circulares de arquivo na exclusão. Em `restauracao.ts`, colocou a reposição antes de liberar e invalidou todos os acessos. Também ampliou as situações sintéticas em `sinteticos.ts`, `tests/apoio.ts` e `tests/banco.banco.test.ts`.

## Correções do banco

As sondas da revisão guiaram as contraprovas nos pontos de entrada locais. O arquivo de testes do banco passou os 30 casos antes de retomar os arquivos. O ciclo do Docker também criou, marcou e removeu um contêiner descartável em execução real.

| Correção | Prova | Commit |
|---|---|---|
| Posse do contêiner e contexto Docker | Simulador recusa um alvo preexistente e apelidos. O Docker local confirma o ciclo de vida com a marca | `a160c66` |
| Linha e chave sem arredondamento, erro sem valor | Chave maior que 2⁵³, inserção e remoção. O erro SQL sintético expõe só código, tabela e passo | `381705d` |
| Captura sempre ativa e detectada pelo catálogo | Gravação em réplica entra no trecho. Desligar e religar exige completa. Modo só réplica é recusado | `621c0c6` |
| Último ponto, formato, origem e atraso | Falta do manifesto e do trecho, troca de acervo inteiro com a mesma chave e alteração do marcador são recusadas. A volta atrasada exige a frase do ponto | `f20d5e1` |
| Exclusões tardias, por versão e encadeadas | A base nasce fechada. A exclusão durante a montagem é reaplicada. A falta do meio ou do fim recusa a volta e uma versão mais nova é preservada | `4313925` |
| Conferência de arquivos | Doze testes, incluindo comparação após gravar e retomada sem sobrescrever | `b3511e6` |

## Junção da privacidade

A primeira rodada de medidas foi feita em `b3511e6`. A junção `657a208` trouxe LG-03 e o commit `dced40a` ligou o ensaio de arquivos à exigência de aceite do serviço. Após a junção passaram 8 testes de inventário, 11 de textos, 13 de isolamento, 30 do banco recuperado e 12 de arquivos recuperados. Tipos, estilo do ajuste e fronteiras passaram.

As tabelas `recovery.*` são criadas no ensaio com dados sintéticos. O diário de chaves será declarado no inventário quando a captura entrar no catálogo migrado do serviço.

## Exclusões recuperadas até a versão anotada

O commit `0dace0f` corrige a volta de versões antigas após uma exclusão. O teste pela API confirmou a falha com a versão que o serviço devolve no recibo. Os cinco testes da lista externa e os 16 de arquivos passaram com a comparação numérica no Postgres, inclusive para arquivo anterior sem cópia, arquivo igual sem reposição e arquivo posterior preservado. A resposta conta separadamente as anotações que removeram ou revogaram algo e as que ficaram sem efeito.

Os JSONs desta rodada separam `exclusoesReaplicadas` e `exclusoesSemEfeito`.

## Montagem antes de publicar

O cenário com 100 mil tarefas mediu da abertura da oficina à limpeza da base descartável. O disco foi amostrado após o dump ser montado, após cada trecho e após comparar os dados. A coluna com WAL inclui o WAL residente de todo o contêiner de destino em cada amostra. Essas medidas excluem a coleta e a transferência. Produção fica por medir em OP-11.

| Ponto | Tempo de conferência | Pico amostrado da base descartável | Pico amostrado da base com o WAL do destino |
|---|---:|---:|---:|
| 1 (completa) | 3,79 s | 127 MiB (133.494.463 bytes) | 255 MiB (267.712.191 bytes) |
| 2 (trecho) | 2,49 s | 127 MiB (133.510.847 bytes) | 271 MiB (284.505.791 bytes) |
| 3 (trecho) | 1,99 s | 127 MiB (133.510.847 bytes) | 271 MiB (284.505.791 bytes) |

A suíte recompôs linhas de todas as tabelas do catálogo por um trecho, cobriu coluna gerada, identidade e 150 mil mudanças e conferiu a falha de montagem, a completa na mesma rodada e a limpeza após interrupção.

A origem completou a cópia inteira e o trecho com um papel sem superusuário, com acesso à leitura das contas e à confirmação da trilha. A restauração sem número e o consolidado recusaram uma cabeceira atrasada. A cópia seguinte preservou a tarefa do ponto mais novo. As contraprovas conferiram a ausência das sentinelas no registro após falhas de conversão, inclusive no pg_restore.

## Pendências fora do ensaio

- OP-06 e OP-11 ainda precisam do destino independente com listagem e inventário de titulares, da captura em produção, da retenção e dos alertas. LG-02 precisa anotar exclusões fora do banco. O formato RCP2 exige guardar a identidade esperada da origem fora do destino, junto da chave.
- MC29-04 precisa medir a recuperação em serviço real. A aplicação direta dos trechos pede superusuário por causa de `session_replication_role`. O caminho de montar em Postgres próprio e importar o dump também precisa de prova no serviço.
- Ainda falta a época do diário para os clientes refazerem a carga. A fila volta ao estado do ponto e precisa de conferência antes de religar.
