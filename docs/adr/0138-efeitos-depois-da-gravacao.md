# 0138 · Efeitos depois da gravação do comando

27/12/2026. Decisão para MC20, autorizada para o lote do extrato.

## Problema

A confirmação de um extrato cria milhares de lançamentos e baixa contas na mesma transação, com um recibo só. Os identificadores e as versões só existem depois de gravar. O caminho dos comandos só aceitava registros lidos antes da gravação (`tambemMudam`), e quem gravasse sem anotá-los deixaria a cópia dos aparelhos parada e os avisos das contas já pagas ligados.

## Decisão

O comando pode declarar `efeitosDepoisDeGravar`. Ela recebe o contexto, o identificador e os campos validados (vazios na exclusão) e devolve, de cada registro que a gravação criou, mudou ou excluiu: tipo, identificador, versão, dono e qual das três mudanças foi.

O serviço a chama na mesma transação, depois de gravar e antes de numerar o diário e fechar o recibo, com o contador do titular já travado. Cada efeito:

- entra no diário, logo depois do registro do comando e do que `tambemMudam` tiver dito, sem número pulado, só com tipo, identificador, versão e operação;
- na criação, entra nos identificadores usados;
- gera o trabalho de quem acompanha o tipo.

Tudo vale junto com o recibo ou não vale. O reenvio devolve o recibo gravado e não chama a gravação nem a opção de novo. Comando sem a opção segue o caminho de antes, sem consulta a mais.

**Teto.** 10.000 efeitos por comando (`LIMITES.efeitosPorComando`). Acima dele a transação se desfaz, sem recibo, com o código `invalido` e uma frase que diz o motivo. É a última barreira: cada módulo recusa antes, com o limite dele.

**Outra conta.** Quem impede escrever na linha alheia é a política por linha do banco. O serviço recusa também o efeito cujo dono declarado não é o titular, e desfaz tudo. O dono é declarado pelo módulo, que o lê da linha: o serviço não sabe a tabela de cada tipo para conferir por conta própria.

## O que não muda

A ordem das travas (contador do titular antes das linhas), o número do diário escolhido depois de gravar, o formato do recibo e o contrato do recebimento.

## Limites

- Quem usa a opção não anota os mesmos registros com `anotarNoDiario`: eles apareceriam duas vezes no diário e avisariam uma vez só.
- A cota de gravações da conta nova conta o comando, e não os efeitos dele.
- O prazo da transação do comando continua o mesmo, de 20 segundos, com 10 por instrução. O teto de efeitos não garante que um lote desse tamanho caiba: quem o usa mede.
- No Mac, a recusa do teto aparece com a frase geral de `invalido`. Um código próprio pediria mudança no contrato de erros e nas frases do app.
