# Conferência de extratos e confirmação ainda indisponível

27/12/2026. MC20-01; as provas ainda não rodaram.

**Superado na confirmação e na reversão** pelo [ADR 0138](0138-efeitos-depois-da-gravacao.md), no mesmo dia: o responsável autorizou a mudança no caminho dos comandos, e as duas passaram a existir. A prévia continua como está descrita aqui.

## Decisão

A pessoa escolhe uma conta bancária e envia um CSV ou OFX ao serviço para conferir, sem gravar a prévia. O arquivo viaja no corpo do pedido, só em memória; o limite é de 2.000.000 bytes e 5.000 linhas. CSV aceita UTF-8 com ou sem marca e Windows-1252, e a pessoa escolhe colunas, data, decimal e sinal. OFX usa o leitor próprio de Finanças. As duas leituras usam a mesma conferência por titular e conta bancária. Não se consulta banco externo.

O serviço marca linha já importada por conta, dia, descrição, valor e número de ocorrência. Duas linhas iguais no mesmo arquivo continuam distintas. Uma linha nova de mesmo valor e até três dias de distância de uma conta em aberto ou lançamento pode ter vínculo sugerido; a prévia indica a existência de uma opção. Erros permanecem na linha. A prévia é reservada ao aplicativo e exige a capacidade de leitura de Finanças. Com valores ocultos, o serviço não entrega as linhas nem o número delas. Nenhum conteúdo do arquivo é enviado ao diagnóstico.

A migração reserva mapa por conta e linhas e efeitos por lote, com políticas por titular. O arquivo original não é guardado. As linhas participam do inventário, cópia e exclusão da conta, e a leitura exportada protege descrições que poderiam ser interpretadas como fórmulas; o JSON de cópia conserva o conteúdo original. Nenhum resultado de desempenho foi medido.

## Confirmação e reversão

A confirmação está desativada. Não há comando que crie lote ou linhas nem baixa por extrato nesta entrega; as tabelas reservadas não implicam importações já realizadas. O botão informa que a confirmação está indisponível.

Foi avaliado usar os comandos de Finanças existentes, um por linha, com identificadores de operação fixos e retomada. Isso permitiria reenviar uma operação sem repetir seu recibo, mas não comprova sozinho que uma baixa foi criada pelo arquivo: `pagarConta` pode reencontrar um pagamento já existente e mesmo assim responder aplicado. Além disso, `desfazerPagamento` compara campos da conta e não exige, na mesma transação, que a versão do lançamento da baixa continue a que o arquivo criou. Uma conferência anterior no cliente deixaria uma corrida entre ler e desfazer, podendo desfazer alteração posterior ou pagamento alheio ao lote. Com os comandos existentes não há garantia suficiente para habilitar essa opção.

O núcleo compartilhado de comandos e a criação de trabalhos não foram alterados. Antes de habilitar a confirmação será preciso uma decisão que garanta proveniência, diário, avisos e reversão concorrente. Se o produto optar por comandos individuais, a importação deixa de ser tudo ou nada e precisará apresentar o progresso e retomar do ponto seguro; essa opção não está implementada aqui.

## Limites desta entrega

O mapa reservado só poderá ser lembrado depois que existir confirmação segura. A prévia não está disponível sem rede. CSV/OFX não têm transmissão de arquivo para outros serviços. As telas de escolha de colunas, erros e confirmação indisponível não têm quadro; precisam de capturas nos dois temas aprovadas. As provas, inclusive as do Mac, aguardam execução na infraestrutura de testes.
