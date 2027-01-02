# 0116 · Cópia de arquivo escolhido no Google Drive

**Proposta em construção, MC22-02 e COPIA-MC22-02.** Uma escolha da pessoa cria uma cópia independente no Drive próprio. O vínculo continua apontando ao original. Repetição de um pedido depois de resposta perdida deve reencontrar a mesma cópia, inclusive se o trabalho tiver sido interrompido. O original nunca é alterado.

A origem é a conexão e o arquivo já confirmados no seletor. Antes das chamadas, a credencial deve ser obtida somente para o titular, a conexão e a permissão vigentes. A chamada ao Google e a leitura em fluxo acontecem fora de transação; a geração e a permissão devem ser conferidas depois da chamada e travadas novamente na transação de publicação. A versão da origem deve ser conferida para não rotular como uma versão bytes de outra. Revogar a conexão invalida tentativas ainda não publicadas, sem apagar uma cópia já concluída.

Os metadados incluem o que a pessoa pode baixar, o tamanho, a versão e o tipo. O endereço de download é montado pelo conector e o acesso fica no cabeçalho. O conteúdo tem limite de bytes e tempo inclusive quando a origem não informa o tamanho. Documento do Google é exportado em PDF ou formato editável, conforme o tipo; o limite de 10 MB é o da **exportação**, não necessariamente o tamanho do documento de origem. Uma recusa por tamanho oferece o vínculo. Se o dono proibir download, a cópia é recusada com motivo.

O aviso de conta de organização usa `hd` retornado pelo Google com a credencial daquela conexão e só depois de conferir `sub` contra a identidade vinculada. Sem resposta, sem `hd` ou sem identidade verificável, a classificação é desconhecida e não autoriza dispensar a confirmação. Nem identidade, domínio, credencial, nome ou conteúdo entram no diagnóstico.

O trabalho deve usar a mesma reserva, conferência, quarentena e finalização do Drive próprio. A versão guardada, a origem e a data acompanham a cópia; espaço é contado uma só vez. A finalidade de arquivo comum identifica ZIP pelos bytes ou usa o tipo binário genérico, sempre como download. Não extrai nem apresenta o conteúdo; a extensão editável pode ser preservada no nome seguro. Falha de rede ou resposta perdida não pode criar duas entradas nem publicar dado sem a conferência. O trabalho deve limpar os temporários e respeitar as regras de descarte da conta.

## Condições de integração decididas

- Dois trabalhos podem preparar a chegada e finalizar a cópia. A conferência de geração e permissão injetada no finalizador **só recusa**; ela nunca substitui nem afrouxa as conferências de tamanho, resumo, tipo pelo conteúdo e espaço. Sem a conferência injetada, o caminho atual deve continuar idêntico e ter prova própria.
- Formatos adicionais ao PDF e às imagens são arquivos comuns, apenas para baixar, sem prévia nem leitura do conteúdo. O tipo deve vir da conferência dos bytes, não da declaração do Google.
- Falhar entre os trabalhos não deixa entrada fantasma nem espaço reservado: a pessoa vê copiando, falhou com motivo ou pronto. A repetição da mesma solicitação não duplica o arquivo nem a contagem de espaço.
- Organização desconhecida recebe o mesmo aviso e confirmação que conta de organização.

## A fronteira entre a finalização e a fila

`finalizarArquivo` confirma a própria transação, e a fila só grava efeitos depois de conferir a posse. Não se refaz nenhum dos dois nem se busca uma transação única.

- **Pedido.** Um comando cria a linha da cópia (`drive_copies`) já com o arquivo, a versão e a operação final sorteados, e com a conexão, a geração da permissão, a versão da origem e o formato. Repetir devolve o mesmo recibo.
- **Primeiro trabalho.** Reserva a chave de chegada, baixa fora de transação e, com a posse conferida, cria a entrada e a versão com tamanho e resumo declarados, pelo caminho do envio.
- **Segundo trabalho.** Finaliza com a operação sorteada e só então marca. Cair entre os dois reencontra o recibo. Conferência em andamento é espera, não falha.
- **Publicar depois de perder a posse não faz mal:** só um dono da conferência publica, os bytes são os do resumo declarado, e o executor seguinte lê o mesmo recibo. O veto só alcança a versão da cópia e recusa quando ela deixou de estar copiando ou a permissão mudou.
- **Compensação, numa transação:** o contador do titular, depois a linha da cópia, depois a versão. Publicada, a cópia é pronta, nunca falha. Senão, falha com motivo, e a entrada sai de vez, como na lixeira esvaziada: não sobra na lixeira um arquivo que nunca existiu.
- **Cancelar** é a mesma compensação, por comando próprio. Excluir o item pelo comando comum mandaria para a lixeira um arquivo que acabou de ficar pronto.

## Reserva da chave antes da versão

A versão exige tamanho e resumo, que só se conhecem depois de baixar, e a chave do envio exige a versão. **Ameaça:** o processo cair no meio e deixar bytes da pessoa sem registro, ou o papel da pessoa escolher uma chave e alcançar os bytes de outra. **Motivo:** duas funções do banco: uma sorteia a chave e a põe na fila de remoção antes do primeiro byte; a outra a retira de lá e a registra como chegada, na mesma transação. **Limite:** só chave do próprio titular, ainda não reclamada e dentro do prazo.

## Cota de conta nova e teto de cópias

A cópia cobra as mesmas cotas do envio comum (ADR 0066). **Ameaça:** a conta recém-criada encher o armazenamento trazendo do Google o que o envio recusaria. **Motivo:** com o tamanho já conhecido, a cobrança vem antes do primeiro byte; é refeita sob a trava do titular, antes de inserir a versão, e a finalização a cobra de novo na imagem que cresce ao ser reprocessada. São no máximo 20 cópias em andamento, o teto dos envios abertos. **Limite:** o documento do Google só tem tamanho depois de exportado, e os bytes recusados ficam na chave reservada até a limpeza.

## Recusas do Google

O 401 pede a renovação do acesso, sem derrubar a conta, e o trabalho volta em um minuto; recusado ainda duas horas depois da primeira recusa (`refused_at`), a cópia falha: o tempo que ela esperou na fila antes não conta. O 403 e o 404 recusam de uma vez; o 403 que pede espera e o 429 são repetidos pela fila. Nome acima de 255 caracteres recusa de uma vez. O acesso recusado não sai do módulo das conexões: a cópia recebe só a função que pede a renovação. **Limite:** a consulta dos metadados pede a renovação e responde que a origem está indisponível; quem escolheu tenta de novo.

## A entrada retirada

Desfazer uma cópia tira a entrada fora de um comando, então a montagem avisa quem acompanha `itemDoDrive`, como a busca: sem isso, as palavras do nome ficariam no índice.

## Limites

- A cópia de imagem é reprocessada pela fila, que roda a partir de quase toda rota. O processador entra sob demanda, só ali: nenhuma rota o carrega ao subir, e `rota-sem-sharp` prende essa única entrada. **Limite:** ele segue no pacote das rotas. Uma porta interna que finalizasse o arquivo de qualquer titular o tiraria de lá, e foi recusada pelo risco.
- Até 50 MB por arquivo; a exportação, até 10 MB, que é o que se guarda inteiro na memória.
- O trabalho espera o download por 90 segundos, e a finalização vale a conferência inteira, de 120. A rota da fila vive 210: o tomado aos 75 ainda termina, com 15 de folga, e tudo fica abaixo da posse de cinco minutos. O plano de hospedagem precisa permitir essa duração.
- O `after` vive a duração da rota que o chamou, então toda rota que dispara a fila declara os mesmos 210. A visita do agendador conta os 75 do começo, também no passo depois de uma exclusão. **Limite:** o aviso do ClickUp espera o intervalo entre cargas antes de rodar de novo, e um trabalho longo tomado depois dessa espera pode passar da rota; a posse vence e a fila o repete.
- Fora da cota de conta nova não há cota de bytes por conta: o espaço reservado é o lugar na pasta (500 itens).
- A cópia só liga com o provedor real do Google configurado. O simulado da construção não tem seletor, então o ambiente local não a oferece.
- Conta suspensa espera sem gastar tentativa. Depois da última tentativa, o que não publicou é desfeito.

**Estado desta etapa:** serviço, tela, inventário, exportação, exclusão, formatos do Mac e provas escritos. Tipos, testes, banco e roteiros de navegador e do Mac não foram executados nesta máquina. Nenhuma conta ou serviço real foi usada.

Fontes oficiais consultadas em 27/12/2026: [baixar e exportar arquivos](https://developers.google.com/workspace/drive/api/guides/manage-downloads), [limite de exportação](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/export), [formatos de exportação](https://developers.google.com/workspace/drive/api/guides/ref-export-formats) e [identidade OpenID](https://developers.google.com/identity/openid-connect/reference).
