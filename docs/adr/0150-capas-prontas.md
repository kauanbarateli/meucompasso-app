# 0150 · Gravuras prontas no Painel e nas pastas

Decisão do MS-67, 31/12/2026. Complementa [0143](0143-imagem-do-topo-do-painel.md).

## Escolha

O aplicativo leva uma gravura para cada formato de cada cena. Só o código da cena circula. As oito opções são Farol, Dunas, Aurora, Trem, Garça, Balões, Casario e Baleia. Não há arquivo da pessoa, endereço remoto nem necessidade de ligar armazenamento.

O Painel continua sendo uma preferência da conta. `panel_cover_scene` distingue as cenas que usam `gravura_1` como reserva. A gravação dos dois campos é uma só. A entidade compara a escolha efetiva, inclusive para conflito entre duas cenas. Nova foto ou escolha anterior limpa a cena. Apagar a foto guardada enquanto há uma cena não apaga a cena.

A pasta ganha `cover_scene` opcional na criação e na edição. Sem ele, vale a foto da pasta ou o desenho anterior. Escolher gravura mantém a foto privada guardada. Desmarcar a gravura volta à foto ou ao desenho. A confirmação de uma foto nova limpa a gravura, uma reserva ou falha não. O campo viaja na mesma linha do projeto.

## Compatibilidade e volta

O leitor antigo recusa a página inteira se receber um código desconhecido em `choice`. A migração mantém a restrição de 0143, acrescenta duas colunas nulas com listas fechadas e estende as duas vistas sem mudar direitos ou identificadores. Linhas sem cena conservam o formato. Em uma cena, o serviço e a vista entregam `choice: gravura_1` e o campo opcional `scene`. O Mac antigo descarta o campo adicional ao ler tanto a resposta quanto a página de sincronização e usa a primeira gravura. O leitor novo converte a cena no valor efetivo na saída para o motor para comparar e enfileirar o mesmo código da tela. A pasta antiga ignora `cover_scene`.

Aplicar a migração antes do serviço. Na volta, deixar as colunas e vistas em vigor. O serviço anterior lê a gravura de reserva e a pasta de antes. Não conhece as novas colunas nem pode desfazer a seleção nelas. Uma aba antiga do site com o validador estrito pode precisar ser recarregada quando outro aparelho escolher uma cena. O contrato de sincronização permanece em v1.

## Provas

A prova de banco exercita os oito códigos, a troca, o conflito, o retorno às escolhas anteriores e as vistas. A de Swift lê uma página com as duas entidades e a resposta da consulta. Repetir com o código em produção, a migração e exemplares de cena, esperando o desenho de reserva no leitor antigo.
