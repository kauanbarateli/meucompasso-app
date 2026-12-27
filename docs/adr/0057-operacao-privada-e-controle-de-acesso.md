# Operação privada e controle de acesso

**Em construção.** Uma operação privada recebe `POST` validado e retorna dados sem recibo. Consulta não serve para valores que não podem ir no endereço; comando serve para gravar dados do produto com recibo e diário (ADR 0017). A operação privada executa em transação somente leitura, com a mesma sessão, conta, origem, aceite e capacidade do caminho comum.

| Ameaça | Motivo da decisão | Limite |
|---|---|---|
| Prova enviada em endereço, recibo ou diagnóstico | Entrada e autorização ficam no corpo; o controle grava só contadores e resumos de passes. O passe fica fora do resumo do comando e do recibo | O cliente e o código do serviço ainda veem o corpo durante o pedido |
| Tentativas simultâneas ou processo que cai após conferir | O serviço reserva a tentativa em transação própria, antes de validar a prova, e não desfaz a reserva na recusa | Um acerto zera o contador; o módulo precisa declarar a mesma via em toda operação que recebe aquele verificador |
| Passe capturado, sessão trocada ou leitura atrasada após troca | Passe aleatório é guardado por resumo, ligado ao titular, recurso, geração e marca HMAC da sessão. A emissão e o uso conferem uma época sob trava; comandos de troca revogam os passes na própria transação | Quem tem a sessão e o passe ativo pode usá-lo. O módulo deve conferir o recurso e a geração atuais e declarar a invalidação em toda troca aplicável |
| Módulo usar a porta para gravar registros | O callback recebe apenas transação somente leitura; escritas técnicas são feitas pelas funções internas do controle | Essa barreira não substitui a revisão de segurança do módulo nem controla efeitos fora do banco |
| Registro técnico sobreviver à conta ou à restauração | Controles são isolados por titular, têm limpeza por prazo e cascata na exclusão; passes não voltam na restauração nem entram na cópia | A limpeza é periódica e não apaga imediatamente após vencer. A restauração precisa executar o descarte de acessos |

O serviço conta pelo relógio do banco. Uma época é um identificador novo, para que a limpeza e a recriação de uma linha não façam uma autorização antiga voltar a valer. Nenhuma prova ou passe em claro vai ao banco, aos recibos ou aos registros de diagnóstico.

A leitura que exige passe o confere em transação técnica antes e depois do callback somente de leitura. Se o bloqueio ou a troca ocorrer durante a leitura, o resultado é descartado. Há um intervalo entre a última conferência e a chegada da resposta: o cliente também descarta operações iniciadas antes do bloqueio ou da troca de conta.

Um comando pode exigir versão exata quando a cifra depende da versão observada. Uma edição atrasada é conflito mesmo se os valores vistos parecerem atuais; assim não se aceita um envelope autenticado para outra versão. O cliente é responsável por preservar a edição e recifrá-la com outro identificador quando resolver o conflito.

Uma troca por comando pode declarar a mesma via de tentativas de uma operação privada. O serviço reserva antes de conferir a credencial, e só zera a contagem no mesmo compromisso da escrita e sob a época que foi observada. Uma resposta já gravada é procurada depois de autorizar a sessão e comparar o resumo do comando, antes de reservar: assim a repetição de uma troca concluída devolve o recibo mesmo que a credencial antiga tenha deixado de valer. O comando com limite não pode ser executado como comando junto. A recusa da credencial não grava recibo nem identifica a causa. A reserva persiste se o processo cair antes da comparação; o módulo deve usar a mesma configuração de grupo, via e recurso da abertura.
