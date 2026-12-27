# Identidade das exclusões na cópia

**Proposta.** Até a primeira publicação, não há acervo legado: a versão 2 exige a identidade do marco de exclusões e recusa formatos anteriores, sem adaptação.

A cópia permanece em `infra/recuperacao`, executada por processo externo ao aplicativo, uma rodada por chamada do agendador e com trava contra sobreposição. O serviço lê a situação registrada pelo executor, alerta e protege gravações, sem acesso às credenciais ou às ferramentas da cópia. O `LISTEN` contínuo serve apenas ao desenvolvimento. A escolha e a comprovação do agendador são condição de abertura pública. A proteção fecha aos 54 minutos; transações do serviço têm teto padrão de 20 segundos. A exportação usa até 30 segundos para gravar o plano de arquivos, guardado desde o início, e até 10 minutos para o retrato somente de leitura. A gravação ainda termina antes dos 55 minutos mesmo sem agendador.

A proteção nasce desligada e só é ativada por operação após conferir o ponto independente e sua marca na origem. A fila arma o prazo de 3 segundos antes de abrir a transação; a duração não foi medida nesta máquina. [PostgreSQL 18: limites de transação](https://www.postgresql.org/docs/18/runtime-config-client.html), consultado em 27/12/2026.
