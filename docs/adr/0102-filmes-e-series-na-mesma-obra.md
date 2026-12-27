# Filmes e séries na mesma obra do livro

**A obra é uma só, com um tipo, e cada tipo tem a sua medida:** página para livro, temporada e episódio para série, minuto para filme (MC17-01). Fica tudo no módulo Biblioteca, nas duas tabelas que já existiam. A obra ganhou ano, duração, episódios por temporada (uma posição por temporada, vazia quando o total não é conhecido), situação escolhida e exclusão com prazo.

**A posição não é gravada na obra: sai do último registro de progresso.** Marcar um episódio ou anotar um minuto cria um registro, e desfazer o retira, o que devolve a posição e a situação de antes sem outra escrita. A situação escolhida pela pessoa vale enquanto não houver registro mais novo que a escolha. Concluir nunca é automático.

O banco segura o que não pode acontecer por fora dos comandos: cada registro leva só a medida do tipo, o minuto fica dentro da duração pelo mesmo limite que já segurava a página, e um registro desfeito não impede corrigir a duração. Reduzir duração ou temporadas abaixo do já visto é recusado.

**Excluir a obra não a apaga na hora.** Ela sai das consultas, pode voltar, e a limpeza diária a leva com os registros depois de 90 dias. É o que permite desfazer também o fim de um vínculo com nota.

**Série e filme ligam-se a projeto como o livro** ([0099](0099-vinculos-do-projeto-com-outros-registros.md)): a Biblioteca declara os tipos `serie` e `filme`. Excluir a obra deixa o vínculo marcado como excluído, e desfazer o devolve.

**A nota da obra é uma nota comum do módulo Notas, e o vínculo entre as duas ainda não existe.** O registro de vínculos do MC08-03 só liga registros a projetos e não tem onde guardar capítulo ou página. A Biblioteca deixa o encaixe na tela (`notaDaObra`) e a porta `lerTitulosDeObras`, e não guarda vínculo nem texto de nota.
