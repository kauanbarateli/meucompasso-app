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

## Regras para quem usa

- **Identificador novo a cada gravação.** Cada confirmação gera identificadores novos para o que cria, inclusive quando o mesmo arquivo é importado de novo depois de revertido. Identificador usado não volta, e o aparelho que guarda cópia não confunde o novo com o que saiu.
- **O registro do próprio comando não é efeito.** Ele já entra no diário pelo caminho de todos. Listá-lo de novo gravaria duas entradas para a mesma mudança.
- **Efeito só do que o banco devolver.** Identificador, versão e dono saem do `RETURNING` da gravação, nunca do pedido. O que a instrução não alcançou não vira efeito.

## O lote do extrato

`importarExtrato` cria o registro `lote_extrato` e `reverterExtrato` o edita; os lançamentos e as contas tocados são os efeitos. O arquivo vai de novo na confirmação, e o serviço refaz a prévia sob a trava do titular: o valor gravado é o que ele mesmo leu, e o FITID não passa pelo aplicativo. A leitura do arquivo é só conta e acontece antes da transação (`conferirAntes`); o que depende do banco fica sob a trava.

O corpo grande é lido só para o pedido que anuncia o comando no cabeçalho `x-app-command` (`corpoPeloNome`). Sem o anúncio vale o limite de antes, e o anúncio falso cai no limite do próprio comando.

O teto do lote é o do leitor, 5.000 linhas, também no OFX. Cada linha gera no máximo dois efeitos (o lançamento e, na baixa, a conta), e 5.000 linhas cabem nos 10.000 efeitos do serviço. As 10.000 linhas do ticket não entram: o leitor recusa acima de 5.000. A medida com o contador preso está em `apps/web/tests/extrato-importacao.banco.test.ts` e **ainda não rodou**; se o outro comando da pessoa não couber nos 5 segundos de espera da trava, o teto desce. A baixa grava uma conta por vez, e um lote com milhares de baixas não foi medido. A medida roda com a conta vazia e com 5.000 lançamentos anteriores, e sai numa linha JSON (`"medida":"mc20"`).

## O que não muda

A ordem das travas (contador do titular antes das linhas), o número do diário escolhido depois de gravar, o formato do recibo e o contrato do recebimento.

## Limites

- Quem usa a opção não anota os mesmos registros com `anotarNoDiario`: eles apareceriam duas vezes no diário e avisariam uma vez só.
- A cota de gravações da conta nova conta o comando, e não os efeitos dele.
- O prazo da transação do comando continua o mesmo, de 20 segundos, com 10 por instrução. O teto de efeitos não garante que um lote desse tamanho caiba: quem o usa mede.
- No Mac, a recusa do teto aparece com a frase geral de `invalido`. Um código próprio pediria mudança no contrato de erros e nas frases do app.
