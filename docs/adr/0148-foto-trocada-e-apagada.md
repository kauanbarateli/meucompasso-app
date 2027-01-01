# Foto trocada ou removida é apagada

30/12/2026. Ticket MS-42. Muda o [ADR 0051](0051-perfil-e-atalhos-da-conta.md) e o [ADR 0143](0143-imagem-do-topo-do-painel.md).

## Decisão

- **Foto de perfil:** quando a nova passa a valer, a anterior é apagada. Remover apaga, pede confirmação antes e não tem desfazer. O “Desfazer remoção” saiu.
- **Foto do topo do Painel:** enviar outra apaga a anterior, esteja ela em uso ou guardada. Escolher uma gravura ou “sem imagem” continua guardando a foto, como no 0143. Reenquadrar não apaga. “Apagar foto” não mudou.
- Vale a mesma regra da capa de projeto: a referência muda e o arquivo anterior sai na mesma transação, por `apagarObjetosPrivados`. Sem migração.

## Como

- `apagarImagens` (`modules/conta/lib/imagens.ts`) apaga as imagens prontas da conta para aquele uso (`foto_perfil` ou `capa_painel`), menos a que passou a valer. Só roda quando o identificador muda.
- **Falha no meio.** Envio que não termina não chega ao comando. Se apagar falhar, a transação inteira volta, e a foto que estava em uso continua.
- **Pedido repetido** recebe o recibo do primeiro e não apaga de novo. Pedido feito sobre uma foto que já mudou vira conflito.
- Os bytes entram na fila de remoção; não somem na hora.

## Mac e site em versões diferentes

- Nenhuma mudança de código no Mac. A miniatura da foto do Painel sai quando a leitura traz outro identificador. Sem internet, um aparelho que ainda não leu continua mostrando a que tem.
- Na fila sem internet ficam só a escolha e o “Apagar foto” do Painel. Nenhum dos dois traz de volta nem apaga uma foto que já foi trocada.
- **App ou aba de antes:** ainda mostram “Desfazer remoção” depois de remover. O serviço recusa com “Esta foto ainda não está pronta.”, porque a foto não existe mais.

## Limites

- Uma imagem enviada por outro aparelho, pronta e ainda não aplicada, sai junto na troca; o pedido que a aplicaria é recusado, e a foto em uso fica. A alternativa era guardar arquivo que nenhuma tela alcança.
- Imagem enviada e nunca aplicada fica até a próxima troca daquela foto ou a exclusão da conta. Não há limpeza periódica para ela.
- Foto antiga que já esteja guardada num ambiente sai na próxima troca daquela foto. No ar, os arquivos ainda não estão ligados.

## O que se perde

Trocar ou remover não tem volta.
