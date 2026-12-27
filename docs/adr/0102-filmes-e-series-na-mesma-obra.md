# Filmes e séries na mesma obra do livro

**A obra é uma só, com um tipo, e cada tipo tem a sua medida:** página para livro, temporada e episódio para série, minuto para filme (MC17-01). Fica tudo no módulo Biblioteca, nas duas tabelas que já existiam. A obra ganhou ano, duração, episódios por temporada (uma posição por temporada, vazia quando o total não é conhecido), situação escolhida e exclusão com prazo.

**A posição não é gravada na obra: sai do último registro de progresso.** Marcar um episódio ou anotar um minuto cria um registro, e desfazer o retira, o que devolve a posição e a situação de antes sem outra escrita. A situação escolhida pela pessoa vale enquanto não houver registro mais novo que a escolha. Concluir nunca é automático.

O banco segura o que não pode acontecer por fora dos comandos: cada registro leva só a medida do tipo, o minuto fica dentro da duração pelo mesmo limite que já segurava a página, e um registro desfeito não impede corrigir a duração. Reduzir duração ou temporadas abaixo do já visto é recusado.

**Excluir a obra não a apaga na hora.** Ela sai das consultas, pode voltar, e a limpeza diária a leva com os registros depois de 90 dias. É o que permite desfazer também o fim de um vínculo com nota.

**Série e filme ligam-se a projeto como o livro** ([0099](0099-vinculos-do-projeto-com-outros-registros.md)): a Biblioteca declara os tipos `serie` e `filme`. Excluir a obra deixa o vínculo marcado como excluído, e desfazer o devolve.

**A nota da obra é uma nota comum do módulo Notas, e o vínculo mora na Biblioteca** (`work_notes`), porque capítulo, página, temporada e episódio são da obra. Guarda titular, versão, obra, identificador da nota e a posição opcional, sem título e sem chave estrangeira para a tabela de Notas.

**A nota é conferida e aberta pelo tipo `nota` do registro de vinculáveis** ([0099](0099-vinculos-do-projeto-com-outros-registros.md)), entregue pela montagem do serviço. A Biblioteca não importa Notas, Notas não sabe da Biblioteca, e o mapa de módulos não ganha linha: não há importação entre eles. Na tela, quem monta o aplicativo põe o começo da nota no bloco da Biblioteca e a obra no topo da nota.

- Uma nota pode estar em várias obras; cada par aparece uma vez, por índice único.
- Nota excluída some da lista da obra e volta se for restaurada: o vínculo fica guardado.
- Excluir a obra preserva a nota e tira o vínculo na mesma transação, com a saída no diário; desfazer o devolve. A limpeza o apaga de vez com a obra, sem cascata, e anota de novo.
- Desligar não toca na nota nem na obra e se desfaz até a limpeza.
- As operações do vínculo são reservadas ao aplicativo: a leitura traz títulos de Notas, e a capacidade de ler a Biblioteca não basta para um cliente de fora vê-los.

## O que se perde

- A cópia legível dos dados traz o identificador da nota, e não o título: a Biblioteca não lê a tabela de Notas.
- Para mudar a posição, desliga-se a nota e liga-se de novo.
