# 0134 · Consultas em lote

27/12/2026. Decisão para CONSUMO-MAC.

## Problema

A abertura do Painel no app de Mac fazia 20 idas ao serviço, uma por bloco, e o teto é 12. Cada ida acorda o banco. Medidas em `apps/mac/roteiro/consumo.spec.ts`, oito horas parado:

`agendaDoPainel`, `agendaDoSeuDia`, `atalhos`, `capaDoPainel`, `centralDeAvisos`, `contagemDeCapturas`, `contasDoPainel`, `drive`, `escolhasDeModulos`, `fusoDaConta`, `leituraAtual`, `minhaConta`, `orcamentoDoMes`, `perfilDaConta`, `perfisDoPainel`, `projetos`, `rotinaDeHabitos`, `situacaoDoCofre`, `tarefasDeHoje`, `tarefasDoSeuDia`.

Além delas, uma leitura da cópia (`motorReceber`). O repouso já estava certo.

## Decisão

`POST /api/v1/lote-de-consultas` atende de 1 a 20 consultas, cada uma pelo nome e pelos parâmetros, e responde na mesma ordem com `data` ou `error` para cada uma. Todas correm na mesma transação de leitura, no papel da pessoa, com o aceite conferido uma vez.

Cada item passa pelo que passaria sozinho: existência para quem pede, permissão, formato da entrada, área desligada pela operação e montagem da resposta. Cada um tem o seu ponto de salvamento: a falha de um desfaz só o que ele fez.

Não entram no lote a consulta de texto digitado, a que lê um provedor na hora e as de um módulo marcado com `foraDoLote`, hoje o Cofre. A recusa é do serviço; a tela e o app têm a mesma lista para nem pedir.

No Mac, o canal da ponte junta as consultas feitas num intervalo de 20 ms (`consultarLote` em `contracts/ponte-mac/v1`). Uma sozinha vai como antes. O canal fica abaixo da leitura da cópia: sem internet, cada consulta recebe a falha e a cópia responde como antes. O app faz um pedido ao serviço, filtra cada resposta pelo formato da sua consulta e aplica a ela o mesmo tratamento da cópia. Nada é guardado depois, e um lote nasce e morre numa página, que é de uma conta só.

Com isso a abertura faz três idas: o lote, `situacaoDoCofre` e a leitura da cópia.

## O que não foi feito

Responder pela cópia local o que o app já tem, com internet, ficou fora, por decisão do Maestro:

- não poupa ida nenhuma: os blocos que sobrassem continuariam no mesmo lote;
- na abertura a cópia ainda não recebeu o que mudou em outro aparelho, e a tela mostraria dado velho;
- só `agendaDoPainel`, `agendaDoSeuDia`, `rotinaDeHabitos` e `perfisDoPainel` respondem inteiras pela cópia. As tarefas não trazem a origem de fora, as capturas não descem na cópia (ADR 0058) e Projetos só usa a cópia com mudança a caminho.

A cópia segue respondendo sem internet ou com fila por enviar, como antes.

## Ameaça e limite

| Ameaça | Defesa | Limite |
|---|---|---|
| Ler o que é de outra conta juntando nomes | A mesma transação no papel da pessoa, com as políticas por titular | Vale o que a política de cada tabela garante, como na consulta sozinha |
| Aplicativo de fora alcançar mais pelo lote | Permissão e reserva conferidas item a item | Nenhuma permissão nova |
| Cofre ou texto digitado num pedido junto | Recusa no serviço, na tela e no app | Consulta nova de módulo reservado depende da marca do módulo |
| Um pedido só custar demais | Até 20 nomes e o teto de corpo do serviço | A visita é contada uma vez por lote, não por consulta |
