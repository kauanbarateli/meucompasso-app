# Retirada de uma reunião

**Retirar vale para a reunião inteira, por conta e `sessionId`.** Pelo Timbro ou apagando o documento de vez no Drive, o texto sai na própria transação e fica um marcador sem título nem texto (`meeting_withdrawals`). As publicações anteriores continuam no banco, marcadas como retiradas, para a consulta responder `revoked` e a entrega antiga ser recusada. Apagar é irreversível: mover para a lixeira não retira.

**Depois do marcador, só o gesto da pessoa traz a reunião de volta.** Toda autorização recebe 410 `reuniao_retirada`, de qualquer instalação, a não ser a manual com `afterWithdrawal: true`, que cria outra publicação e outro documento, a partir da revisão 1. O marcador permanece, então as correções seguintes também levam o campo, e uma entrega que esperava na fila de outro Mac continua recusada. Depois do marcador, sem nada recebido, só a revisão 1 passa: uma correção parada sem rede é recusada de vez, e não volta a contar como numa cópia restaurada. O campo não diz qual retirada a pessoa viu: um envio de novo nunca autorizado, parado sem rede, passa mesmo depois de outra retirada. O código substitui o `publicacao_retirada` do ADR 0108.

**O Drive avisa por um gatilho, não por import.** Arquivos não depende de Reuniões. Como na limpeza do preparo, a migração de Reuniões observa `drive_transcripts`: apagar pelo papel da pessoa marca a reunião e agenda o trabalho. A exclusão da conta (outro papel) e a restauração não passam por ele.

**O resto sai por trabalho.** Os derivados (resumo, sugestões, o andamento deles e o vínculo com a agenda) caem em cascata com o documento, na própria transação; módulo novo que guardar trecho fora dali precisa sair junto, e uma varredura de todas as tabelas reprova quem não sair. O trabalho `retirada` anota o marcador fora do banco e segue mesmo com o módulo desativado.

**A cópia do marcador fora do banco usa o registro de exclusões** ([ADR 0070](0070-suspensao-e-exclusao-da-conta.md) e [ADR 0078](0078-identidade-das-exclusoes-na-copia.md)), com o tipo `meeting`: sessão e documento, só identificadores. Restaurar uma cópia anterior apaga o documento anotado e repõe o marcador; o que foi enviado de novo tem outro documento e fica. Enquanto não há registro, a retirada vale no banco e a anotação volta a ser tentada a cada hora. As marcas que a migração criou para exclusões antigas não têm trabalho: a limpeza periódica o agenda.

**Ameaça:** uma tentativa antiga, outro Mac ou uma restauração trazerem de volta um texto que a pessoa retirou. **Limites:**

- As cópias de segurança guardam o texto até o prazo de expurgo.
- Um pacote de "Baixar meus dados" que já estava pronto continua com a transcrição até vencer, em 7 dias. A tela da retirada diz isso.
- Sem registro de exclusões fora do banco, restaurar uma cópia anterior pode trazer a reunião de volta. O mesmo vale se o banco se perder entre a retirada e a anotação.

A conversa do assistente registra os identificadores de todas as transcrições lidas, inclusive as não citadas. A retirada remove a resposta e as propostas pendentes na mesma transação; decisões e operações em andamento mantêm só o histórico sem o pedido. A restauração reaplica a mesma retirada antes de disponibilizar o banco.
