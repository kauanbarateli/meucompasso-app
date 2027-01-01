# Foto de capa do livro

31/12/2026 · MS-57 e MS-58. Complementa os ADRs 0097, 0147 e 0148.

Cada livro usa uma foto privada, o número de uma capa da Open Library ou a gravura do aplicativo. O serviço nunca manda a foto à Open Library. A busca só acontece a pedido da pessoa. As duas funções podem ser desligadas separadamente.

## Gravação

- O cadastro vem primeiro. A casca pede a reserva de um PNG de 800 × 1200 com finalidade `capa_livro`. A tela associa a reserva ao livro pelo comando `alterarCapaDoLivro`, com `pending_photo_id`. No Mac, quem conduz esse envio é a parte nativa.
- A mesma pessoa precisa ser dona do livro e do arquivo. A trava da conta serializa reservas. A conclusão só aceita o objeto ligado a um livro ativo. O comando de aplicação exige a versão vista, troca `photo_id` pelo identificador reservado, zera `pending_photo_id` e o serviço limpa `cover_id`. O número anterior continua valendo até a aplicação.
- Na edição, `alterarObra` com `cover_id` explícito troca pela capa da internet ou, com nulo, pela gravura. A presença do campo exige a versão vista. Omiti-lo preserva a foto. Alterar o título, sozinho, não muda a capa.
- A troca descarta os objetos privados anteriores na mesma transação. Os bytes entram na fila de remoção, como no ADR 0148. Um envio interrompido mantém a capa anterior e pode ser repetido.
- A leitura da Biblioteca, da sessão e do Painel já traz o identificador privado. O site reúne até 128 identificadores por pedido a `POST /api/v1/arquivos/leituras`. A sessão e o aceite são obrigatórios. A finalidade precisa autorizar a leitura em lote, limitada às fotos aplicadas dos livros ativos do titular. Os bytes ainda vêm individualmente do armazenamento. O app pode usar a leitura individual já existente. Sem imagem disponível, a tela mantém a gravura.

## Prazos e retorno

A exclusão da obra solta a reserva imediatamente. A limpeza diária elimina envios sem aplicação após 24 horas e a foto de livro excluído após 30 dias. A obra permanece recuperável até a limpeza de 90 dias. Restaurar depois de removida a foto mostra a gravura. A exportação liga a foto ao livro e inclui o arquivo privado. A exclusão da conta também retira as reservas.

A migração só acrescenta colunas opcionais, referências por titular, regras validadas em uma segunda etapa e índices parciais. A versão anterior continua funcionando com as colunas vazias. Se houver retorno depois de usar fotos, a versão antiga não reconhece esses dados nem executa os prazos novos. Nessa versão, deve-se manter a busca desligada também, pois uma capa online sobre uma foto violaria a regra de exclusividade. Retomar o serviço novo restabelece a leitura e a limpeza.
