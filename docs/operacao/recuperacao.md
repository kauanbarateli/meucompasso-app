# Recuperar o banco e os arquivos

O procedimento executável é um [ensaio local](../../infra/recuperacao/README.md) com dados sintéticos. A rotina de produção depende de OP-06 e OP-11. Para ensaiar a volta inteira, com as pessoas e o Mac, use o [exercício completo](#exercício-completo).

## Repetir o ensaio local

1. Abra a raiz do repositório com o Docker local ligado. Use `recuperacao-ensaio` como alvo. O comando cria contêineres locais descartáveis e só remove os que confirmam a marca da rodada. Um alvo já ocupado é recusado.
2. Rode uma falha por vez. Neste Mac, execute cada linha pela fila da máquina.

   ```sh
   node infra/recuperacao/ensaio.ts --alvo recuperacao-ensaio --falha perda-do-projeto
   node infra/recuperacao/ensaio.ts --alvo recuperacao-ensaio --falha arquivo-corrompido
   node infra/recuperacao/ensaio.ts --alvo recuperacao-ensaio --falha registro-removido
   node infra/recuperacao/ensaio.ts --alvo recuperacao-ensaio --falha rotina-parada
   node infra/recuperacao/ensaio.ts --alvo recuperacao-ensaio --falha rotina-parada --aceitar-atraso "aceito o ponto 3 com 130 minutos"
   ```

3. Na rotina parada, o primeiro comando deve recusar o ponto de 130 minutos. O segundo confirma a volta após aceitar esse atraso.
4. Leia `aprovado`, `perdaDeDados` e `tempoForaDoAr`. `aprovado` indica que as conferências do cenário bateram, inclusive as recusas esperadas. `dentroDos60Minutos` informa se a volta respeitou a meta. Em caso de interrupção, repita o comando desde o início.

## Exercício completo

Um comando roda o erro de operação e a perda total do projeto e confere a volta ([ADR 0119](../adr/0119-exercicio-de-restauracao.md)). Quem repete não precisa conhecer o código.

1. Ligue o Docker local, com a imagem do Postgres já baixada: o exercício não baixa nada. As portas 55051 e 55052 precisam estar livres.
2. Na raiz do repositório, com as dependências instaladas, rode. Neste Mac, pela fila da máquina.

   ```sh
   node infra/recuperacao/exercicio.ts --alvo recuperacao-ensaio --saida relatorio.json
   ```

3. Saída 0: tudo conferido. Saída 1: alguma conferência falhou ou o exercício parou no meio. Saída 2: recusado, quase sempre porque o alvo já tem contêiner; não apague o que não é seu, escolha um sufixo (`recuperacao-ensaio-2`).
4. No relatório, leia em cada item de `cenarios`: `conferencias` (a frase diz o que foi conferido e, na falha, onde), `ponto` (qual foi usado e a idade dele), `cronometro` (tempo de máquina de cada etapa, em milissegundos), `diferencas` (o que se perdeu por ser posterior ao ponto e o que a fila do Mac recuperou) e `modulos`.
5. Guarde o relatório com a data. `repetirAte` diz até quando ele vale.

| Conferência que falhou | O que olhar |
|---|---|
| Ponto com mais de 60 minutos | A frequência da cópia. Não aceite o atraso só para o exercício passar. |
| Algo da conta excluída voltou | A lista de exclusões fora do banco: se a anotação aconteceu e se a tabela citada é apagada na reaplicação. |
| Módulo diferente do ponto | As tabelas citadas. Módulo novo pode ter gatilho ou migração que a restauração não respeita. |
| Tabela de módulo sem linha | Acrescente o exemplar em `packages/testes/tests/exemplares.ts`. |
| Arquivo faltando | A lista de versões do ponto e o acervo. Sem os bytes, o ponto não serve. |
| E-mail para sair ou ação externa repetida | Pare. Não religue o agendador de uma base restaurada até entender. |
| Comando do Mac perdido ou duplicado | A época do diário e o recibo da operação. |

O exercício não cobre o aplicativo do Mac instalado, o ambiente de ensaio de verdade nem o tempo de decidir e trocar endereços. Para um acervo que já exista, o comando pronto é o de baixo, que restaura em uma base isolada desta máquina. Ainda não há acervo do ambiente de ensaio: ele nasce com a rotina e o armazenamento de OP-06 e OP-11.

## Restaurar um acervo existente

`node infra/recuperacao/restaurar.ts`, com a pasta do acervo, o arquivo da chave e a identidade da origem ([parâmetros](../../infra/recuperacao/README.md#restaurar-um-acervo-que-já-existe)). Restaura em um contêiner descartável e entrega o relatório; não abre o serviço.

## Preparar uma recuperação

1. Registre a hora da falha. Preserve a cópia e o armazenamento que sobreviveu.
2. Separe o acesso ao destino, a chave de cópia de 32 bytes e os segredos do serviço e do banco. Guarde a identidade da origem junto da chave. Guarde as duas fora do acervo e do repositório.
3. Mantenha o serviço desconectado da base isolada. Na base de recuperação, mantenha desligados e-mail, IA, conectores, agendador e limpeza do armazenamento.
4. Abra uma base vazia para o ponto escolhido. Use um armazenamento vazio ou preserve o que sobreviveu. A restauração reaplica exclusões antes de repor os arquivos e preserva os objetos já gravados.

| O que você vê | O que fazer |
|---|---|
| O projeto inteiro se perdeu | Use o último ponto íntegro. Confira a reaplicação das exclusões antes de trocar os endereços e segredos. |
| Um trecho ou dump está corrompido | Escolha pelo número um ponto que o banco consiga montar. Confira também os arquivos daquele ponto. |
| Há linha de arquivo atual sem conteúdo íntegro | Se a origem conserva os bytes, faça uma cópia completa e tente de novo. Se um objeto sobrevivente está corrompido, recomece em uma base nova com armazenamento vazio. Se os bytes se perderam, procure um ponto anterior íntegro. Se for preciso prosseguir com faltas, registre a decisão e as contagens por conta. |
| Um registro foi apagado por engano | Restaure o ponto anterior ao engano em base isolada e recupere só o registro necessário. Se conservar o identificador, grave uma versão maior que a anotada na exclusão para manter o registro na próxima restauração. Ainda não há comando para copiar um único registro para o serviço em uso. |
| A cópia tem mais de 60 minutos | Confira o motivo da parada e as perdas desde o ponto. Registre a decisão e use a frase exata exibida na recusa. A idade do ponto é distinta do tempo para voltar a atender. |
| Falta um item ou a referência da lista de exclusões | Recupere o original íntegro da lista antes de liberar a base. Sem ele, uma exclusão pode reaparecer. |
| O registro do último ponto sumiu ou a cabeceira está atrasada | Confira os pontos indicados, escolha explicitamente o número e confira os arquivos dele. |
| A restauração parou antes de liberar a base | Mantenha essa base fechada. Recomece pelo mesmo ponto em outra base vazia. O armazenamento reutiliza os objetos íntegros da tentativa anterior. Se um deles estiver corrompido, use armazenamento vazio. |

## Conferir antes de liberar

1. Leia a contagem de linhas sem arquivo atual, versões antigas sem arquivo e arquivos sem linha por conta. Registre só identificadores e totais. `owner_id: null` indica que o inventário não conseguiu identificar a conta. Preserve as sobras para a limpeza autorizada.
2. Confirme que exclusões e revogações seguem válidas e que uma sessão antiga falha. **Todas as sessões, tokens e códigos foram derrubados.** As pessoas entram de novo no navegador e em cada aparelho. Senha e e-mail trocados depois do ponto voltam ao valor anterior. Avise as pessoas afetadas e informe o ponto restaurado.
3. Confira os trabalhos pendentes antes de religar o agendador. Avise que envios de arquivo interrompidos precisam ser enviados de novo.
4. Faça uma cópia completa da base restaurada. A época do diário muda na restauração, e o aplicativo refaz a cópia local; o que ainda não tinha sido enviado continua na fila dele. O [exercício completo](#exercício-completo) confere isso com o motor de sincronização; com o aplicativo instalado, ainda não foi exercitado.
5. Os avisos já vencidos na hora da restauração não saem de novo por e-mail. Se algum não tinha saído antes da falha, ele continua só na central.

## O que falta para valer no serviço

1. A captura virar migração. [ADR 0032](../adr/0032-copia-por-chaves-e-ponto-no-destino.md)
2. O serviço anotar exclusões e revogações fora do banco, na hora.
3. A rotina, o destino e os alertas (OP-11 e OP-06), com a retenção de 30 dias.
4. O armazenamento real listar os arquivos com o inventário privado de chaves e titulares (OP-06).
5. Um exercício no ambiente real, incluindo a publicação e o tempo completo até voltar a atender. O local está no [exercício completo](#exercício-completo).

## Condição para abertura pública (OP-11)

A proteção nasce desligada; após a primeira publicação, ative-a com o comando `--ativar` descrito no [ensaio de recuperação](../../infra/recuperacao/README.md), que confere a ponta do acervo e a marca na origem.

A cópia é executada fora do aplicativo, por comando de infraestrutura chamado uma vez por um agendador externo, com trava para impedir execuções simultâneas. O serviço não recebe a chave ou credencial da cópia: lê a situação registrada, alerta e protege gravações. O `LISTEN` contínuo é somente de desenvolvimento. A escolha e a comprovação do agendador, inclusive frequência e atrasos, são condições de abertura pública. Para a promessa dos alertas aos 45 minutos, avalie um agendador de minuto a minuto e suas garantias; não há serviço contratado por esta decisão. A proteção fecha aos 54 minutos e limita por padrão a transação do serviço a 20 segundos, mesmo se o agendador parar. O plano de arquivos da exportação tem teto de 30 segundos após a mesma guarda; o retrato somente de leitura tem teto de 10 minutos. Antes da abertura, ensaie falha e retomada com dados sintéticos.

O Vercel Schedules pode atrasar ou repetir execuções; no plano Hobby a frequência mínima é 15 minutos e a janela é de 15 minutos. Nos planos Pro e Enterprise a janela padrão é de um minuto, e entregas ainda podem chegar depois dela. Portanto, a configuração por si só não comprova atendimento pontual aos 45 minutos nem substitui a observação e a proteção no pedido. Fonte: [Vercel, conceitos de Schedules](https://vercel.com/docs/schedules/concepts), consultada em 27/12/2026.
