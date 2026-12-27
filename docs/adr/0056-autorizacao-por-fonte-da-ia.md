# Autorizar inteligência artificial por fonte e limitar seu gasto

## Conteúdo enviado sem autorização

Cada fonte tem autorização própria por titular. A lista de módulos aceita somente as fontes declaradas no catálogo. A montagem valida esse catálogo antes de servir pedidos. O Cofre fica fora do catálogo, dos tipos e da restrição do banco. Contas conectadas aparecem separadas, a partir da porta de Conexões. Apoiam a consulta de estado, geração e escopos, sem devolver credenciais. Uma autorização para a IA fica vinculada à geração da conexão e à versão informada da política do fornecedor. Fonte nova entra desligada. O leitor cadastrado resolve os identificadores dentro da transação do titular, sem aceitar conteúdo livre do chamador.

A porta exportada é `@app/assistente/servidor`. O adaptador de transporte mora em `@app/conectores/ia` e recebe somente os trechos selecionados. Os leitores são código de confiança do servidor. A origem de um texto depende do leitor que consulta o módulo. A autorização da IA não concede acesso adicional à conexão. Uma fonte só fica disponível para autorização quando há leitor e descrição cadastrados. O leitor de conexão cruza o titular, a conexão autorizada e os identificadores pedidos para não consultar outra conta de origem do mesmo titular.

## Acesso no aplicativo de Mac

Uma capacidade concedida a um cliente externo não pode revelar nem alterar a autorização da IA. O cookie da web e o aparelho do Mac reconhecido pelo serviço são sessões do aplicativo próprio. A leitura e a escrita têm capacidades distintas para o Mac e continuam reservadas ao aplicativo. O aceite novo inclui essas capacidades. Aparelhos com concessões anteriores precisam renovar a autorização antes de abrir os Ajustes de IA. A ponte libera só os campos que a tela usa e confirma as recusas com as frases do app.

## Revogação concorrente

A montagem consulta fontes e permissões antes de ler conteúdo. Antes de iniciar o transporte, confere novamente as versões das permissões e a geração e o escopo da conexão. Se qualquer trecho ficou desautorizado depois de montado, descarta o pedido inteiro. A última conferência usa travas de leitura em linhas de Conexões e de permissões. Elas duram até a gravação do resultado confirmar na mesma transação. Uma revogação que confirma primeiro descarta o resultado, mesmo que já tenha sido concedida uma autorização nova. Uma gravação que venceu a disputa conclui antes de a revogação confirmar. A revogação não consegue apagar uma requisição já iniciada no fornecedor.

A lista de recuperação recebe o titular, o identificador e a versão da autorização retirada em um registro `ai_permission`. Ao reaplicar o registro, a restauração desliga a versão que existia na cópia e preserva uma autorização posterior. A anotação das revogações pelo serviço nessa lista ainda está pendente no OP-11.

Nenhuma transação espera pela resposta da rede. A gravação toma o contador antes das fontes, na ordem dos comandos, e tem prazo de três segundos. A revogação pode prosseguir se a gravação não terminar nesse prazo.

O despacho só inicia depois de confirmar a marca no banco. Uma falha sabidamente anterior ao envio devolve a reserva. A fila e a próxima reserva retiram reservas pendentes por mais de cinco minutos que ainda não têm essa marca. Se o processo cair depois de confirmar a marca, o despacho fica incerto: o serviço conserva a reserva e não repete o envio.

## Teto e registro de uso

O teto configurado é aplicado separadamente a cada titular e mês UTC. O mês UTC segue a cobrança do fornecedor e mantém o saldo quando a pessoa troca o fuso. Ao atingir o teto, Ajustes mostra a data e a hora da renovação no fuso da pessoa. Sem teto ou com saldo esgotado, nenhuma chamada sai. A transação que reserva o gasto serializa as reservas do mesmo titular. Confirma a reserva antes de o transporte iniciar. A moeda é a mesma do teto e do adaptador configurados. Cada custo positivo é arredondado para cima ao centavo. Zero continua zero. A reserva usa um máximo rígido declarado pelo adaptador. A resposta confirmada substitui a reserva pelo custo real em uma transação própria. Uma falha na gravação do resultado não desfaz esse acerto. O custo informado é conferido antes do texto, inclusive quando a origem responde com erro e informa a cobrança. Se faltar uso confiável, inclusive em recusa, resposta malformada ou demora excedida, a reserva continua comprometida.

Um adaptador tem de conseguir limitar o custo do pedido inteiro, incluindo raciocínio e encargos, antes de ser definido na montagem. Se o custo informado ultrapassar a reserva, o serviço guarda o custo, descarta o resultado e suspende chamadas futuras para o titular no mês. Só a integração com o fornecedor real pode provar os limites de cobrança do adaptador.

O banco conserva fontes, quantidade, custo e data até a exclusão da conta, com políticas por titular, inventário e exportação. Nenhum trecho do pedido ou da resposta entra nesse registro. Diagnóstico fica em tipo, código, duração e contagem. O simulador captura o pedido na memória exclusivamente para os testes sintéticos.

O recurso fica indisponível na montagem padrão enquanto a política e o fornecedor estiverem pendentes. Nenhum adaptador real é ligado pelo MC24-01.
