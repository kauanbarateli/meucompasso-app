# Ocultar atalho e desativar módulo

27/12/2026. Escrito com o ticket MC04-03; as provas ainda não rodaram.

## Decisão

- **São duas coisas.** Ocultar é só do menu: endereço direto, avisos, conexões e blocos continuam. Desativar para o módulo da pessoa: comandos, trabalhos, blocos, avisos e conexões dele. Nenhum dos dois toca os dados.
- **Uma tabela, por pessoa** (`module_settings`). A arquitetura a punha no Painel; ela ficou em `packages/servidor`, ao lado do interruptor da operação, porque quem a lê é o caminho comum. A tela e o menu continuam no Painel.
- **Uma pergunta só.** `exigirModuloLigado` confere o interruptor da operação (ADR 0076), que vale mais, e depois a escolha da pessoa. Comandos, arquivos, Timbro, abertura de conexão e fila de trabalhos passam por ela.
- **Consultas não param.** Ler, baixar e excluir a conta continuam valendo com o módulo desativado.
- **Recusa sem recibo, com o código `modulo_desativado`.** A fila do aparelho guarda o comando e envia se o módulo voltar.
- **Trabalho na fila termina cancelado** ao desativar, sem efeito de fora. O que já começou confere a escolha antes de gravar e também termina cancelado.
- **Cada módulo declara** em `desativacao` o que para, como pausa e como retoma. O registro do produto não aceita módulo sem declaração. Tarefas (sustenta o Painel), Conta, a cópia dos dados e as próprias escolhas não se desativam; a operação também não desliga as escolhas nem o Painel, que é a tela inicial.
- **Retomar não depende da fila antiga,** que a limpeza apaga: Avisos marca de novo o que ainda vai tocar, Finanças as repetições, e Conexões a renovação e a lista de calendários.
- **O que segue mesmo desativado:** no Drive, o apagamento do que já foi excluído; em Conexões, apagar a cópia vencida e, com a conta em exclusão, a revogação.
- **Cofre.** Não há o que pausar no serviço: a chave só existe na tela aberta, que fecha ao se chegar nos Ajustes.

## O que se perde

- Sem internet, o app do Mac não sabe as escolhas e mostra o menu inteiro. O comando continua recusado no envio.
- Um efeito de fora já em andamento no instante da desativação pode terminar no serviço de fora; o resultado dele não é gravado.
- Os blocos de uma área desativada podem aparecer por um instante, antes de a escolha chegar.
