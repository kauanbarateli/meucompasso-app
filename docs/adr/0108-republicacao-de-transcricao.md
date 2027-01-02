# Republicação de transcrição

**Uma correção é a revisão seguinte do mesmo documento.** Cada revisão é uma publicação, com prévia e autorização próprias; o documento do Drive é o mesmo, e o endereço não muda. A atual de uma sessão é a maior revisão recebida pelo titular. A autorização sem texto não reserva a revisão: a unicidade no banco vale só para o que foi recebido, senão uma autorização abandonada travaria a reunião.

**Uma regra só para repetição:** a mesma chave com o mesmo conteúdo devolve o recibo original, mesmo depois de uma revisão mais nova. Qualquer outra chave concorre como entrega nova, e revisão que não é maior que a atual recebe `revisao_antiga`, com o número da atual. Só o titular que pede o conhece.

**Um emissor por reunião: o aparelho que publicou a atual.** O cliente OAuth é o mesmo em todos os Macs, então a instalação é o aparelho pareado. Outro aparelho recebe `outro_emissor` até autorizar com `takeOver`, o que a pessoa confirma na prévia. A ordem das recusas é retirada, revisão antiga, salto e, só então, emissor: confirmar a troca não deixa entrar revisão atrasada. O emissor só muda quando o texto chega.

**O derivado perde a validade num ponto só, na transação da substituição.** Reuniões chama `apagarDerivadosDaTranscricao` com a transcrição e a revisão nova. Se o descarte falhar, a revisão não entra. O registro do ADR 0106 é obrigatório: não há descarte vazio nem substituto que possa ignorá-lo. O tratamento de vínculos para falas removidas ainda dependerá de implementação própria.

- Documento na lixeira recebe a revisão nova: o endereço é o mesmo, e restaurar traz a atual. Excluído de vez, a sessão responde `publicacao_retirada`.
- Publicação anterior a esta decisão não tem aparelho gravado e não trava o emissor.
