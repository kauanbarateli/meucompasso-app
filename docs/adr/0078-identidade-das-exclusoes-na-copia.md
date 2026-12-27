# Identidade das exclusões na cópia

**Proposta.** Até a primeira publicação, não há acervo legado: a versão 2 exige a identidade do marco de exclusões e recusa formatos anteriores, sem adaptação.

A cópia permanece em `infra/recuperacao`, executada por processo externo ao aplicativo, uma rodada por chamada do agendador e com trava contra sobreposição. O serviço lê a situação registrada pelo executor, alerta e protege gravações, sem acesso às credenciais ou às ferramentas da cópia. O `LISTEN` contínuo serve apenas ao desenvolvimento. A escolha e a comprovação do agendador são condição de abertura pública. A proteção fecha aos 54 minutos, com limite de 20 segundos por transação do serviço, para preservar a promessa de 55 minutos mesmo sem agendador.
