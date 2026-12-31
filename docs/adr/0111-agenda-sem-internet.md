# Agenda sem internet

**Confirmado para construção em MC11-03.** No Mac sem rede, a pessoa consulta a semana e mexe nos próprios compromissos. Os das contas Google aparecem só para leitura, com o horário da cópia.

**A cópia leva o que a Agenda já tem, por visões.** Evento, reserva, preferência do filtro e evento do Google são tipos de cópia declarados por Agenda e Conexões; não há tabela nova. A janela vai de 30 dias atrás em diante, com um dia de folga pelo fuso, e a leitura no Mac recusa a semana que começa antes disso ou mais de 90 dias à frente. O corte à frente fica na leitura porque o que entra na janela só com a passagem do tempo não muda no diário.

**Quem grava ou apaga um evento do Google anota no diário.** Sem isso o Mac nunca saberia da saída. O contador da conta é travado antes das linhas, também nos trabalhos da fila, na ordem de todo comando. Desconectar, ocultar um calendário, perder a permissão e a retenção passam pelo mesmo ponto.

**A fila só leva valor simples.** Horário, repetição e exceção moram na cópia como texto em JSON e voltam a ser objeto no envio. A semana local usa a mesma montagem do serviço (`lib/montagem.ts`), e Conexões entrega os eventos do Google pela sua porta `local.ts`, com a mesma regra de link.

**Excluir sem rede manda `excluido`.** A tela exclui com a versão vista; quem tem uma edição sua na frente não a sabe. O serviço aceita as duas formas e, na segunda, confere a versão pelo caminho comum, também atrás de outra operação.

**Só o que com certeza não saiu entra na fila.** Sem resposta, a tela repete a mesma operação, como na web.

## O que se perde

- Desfazer uma exclusão, restaurar, mudar o filtro e a categoria de um compromisso do Google pedem internet.
- Logo depois de atualizar o app, antes da primeira sincronização, ou numa Agenda sem nenhum registro, a tela sem rede diz que precisa de internet em vez de mostrar a semana vazia.
- A conta Google que precisa reconectar aparece como ativa sem rede.
- Uma série com mais de 600 KB de exceções fica fora da cópia.
- Dois comandos sem rede sobre a mesma série podem terminar em conflito, que a pessoa vê e descarta.
