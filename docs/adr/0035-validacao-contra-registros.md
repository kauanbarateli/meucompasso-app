# Validar comandos contra registros existentes

**Decisão para MC16-01.** A regra pura de um comando examina somente os campos validados que ele recebe. Quando a decisão depende do que já está gravado, o módulo usa `impedimento`: ele recebe a transação do titular e os campos validados, e pode recusar com código e mensagem antes de gravar.

O impedimento roda também na criação e na exclusão; nesta última recebe um objeto vazio. A edição verifica primeiro os conflitos. A trava do contador do titular mantém a consulta e a gravação serializadas com os demais comandos da conta. Uma recusa conserva o recibo, mas não cria registro, identificador usado ou mudança no diário.

Na Biblioteca, o impedimento confere o total e a página derivada dos registros, inclusive ao corrigir ou excluir. Recuar exige confirmação no comando. A regra pura continua responsável por verificações que não dependem do estado gravado.
