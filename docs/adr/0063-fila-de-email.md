# Fila de envio dos e-mails da conta

Confirmado em 27/12/2026 para o envio com simulador. Domínio e provedor não estão escolhidos.

## Decisão

As mensagens do login saem por uma fila própria, `identity.email_outbox`, atrás de `packages/servidor/email.ts`. O provedor entra pela porta `packages/conectores/email.ts`. Os pontos que pedem um envio continuam chamando `enviar(para, link, …)`.

- **Tabela própria, e não `jobs`.** `jobs` não guarda conteúdo, e o trabalho roda no papel da pessoa, que não alcança o esquema da identidade.
- **O link fica cifrado na fila.** AES-256-GCM com `EMAIL_SEGREDO`, versionado, presa à linha e ao titular; do mesmo segredo sai o resumo dos endereços. A linha é apagada ao sair, ao ser recusada ou desistida; a que vence some na limpeza diária.
- **A mesma mensagem em toda tentativa.** Substitui o que o [ADR 0050](0050-recuperacao-de-senha.md) previa, emitir um link novo a cada repetição: com o link guardado, o provedor reconhece a repetição pela chave e não entrega duas vezes, e não sobram links vivos a mais.
- **Conferido na hora de enviar.** Prazo, supressão e, nas mensagens com link, o dono do endereço e se o link ainda vale.
- **A resposta sai antes de qualquer trabalho.** A procura da conta acontece depois dela, uma de cada vez por instância, e a entrega usa conexões próprias, poucas. Essa vez é só dos pedidos anônimos: o aviso de segurança não espera por ela, e sai na frente da fila. Um passe de envio por vez; a trava da fila não espera.
- **Um pedido novo tira o anterior** do mesmo tipo que ainda não saiu. O que já saiu continua valendo, como no ADR 0050. Aviso de segurança nenhum tira outro.
- **Aviso de segurança** (senha trocada): fora de todo limite, sem teto de tentativas, só o prazo de um dia encerra. Vai ao endereço que era da conta quando aconteceu; só a exclusão da conta o cancela.
- **Limites por endereço,** guardado como resumo com chave: na recuperação, 5 por hora contando só os links que ainda valem. Cada tipo, fora o aviso, tem o seu teto de 10 por dia: a confirmação não gasta a vaga da recuperação. Passado o teto, a recuperação não para, sai uma por hora depois da última. Passado um limite, a mensagem espera a vaga; se vence antes, é descartada com o motivo. Não muda a resposta de quem pede.
- **Posse numerada.** O envio é largado aos 30 segundos e a posse dura 60. Quem perdeu a posse não grava espera nem tentativa; só o que de fato saiu é registrado, uma vez.
- **Nada some calado.** Cada descarte vai ao diagnóstico com tipo, código e contagem, e a contagem do dia separa enviado, devolvido, reclamação, desistência e suprimido.
- **Configuração errada desliga só o e-mail:** remetente ou segredo inválidos vão ao diagnóstico, e o resto do serviço abre.

## O que se perde

- Queda entre a resposta ao pedido e a gravação na fila: a mensagem não existe, e a pessoa pede outra.
- Queda entre o provedor aceitar e a linha ser apagada: a mensagem é tentada de novo com a mesma chave. Com um provedor que não reconhece a chave, chegam duas, com o mesmo link.
- Passado o teto do dia, quem pede a recuperação pode esperar até uma hora. Pedida de novo depois disso, sai na hora; a que ficou esperando só sai quando algum pedido ou o agendador passar pela fila.
- Quem usar as 10 confirmações do dia de um endereço deixa o dono sem confirmar até a vaga abrir.
- Tirar a versão anterior de `EMAIL_SEGREDO` esquece as supressões gravadas com ela ([como trocar](../operacao/email.md#trocar-o-segredo-do-e-mail)).

## Ainda não existe

- Rota para o provedor avisar devolução e reclamação (`registrarRetorno` é a operação que ela chamará). Depende de saber como o provedor assina o aviso.
- Envio em produção: sem provedor, a produção não monta a fila e não envia nada.
- Aviso de cota a partir de `contagemDoDia`, que é do OP-08.


### Ajuste MC03-04: recuperação adiada

A recuperação não é descartada por esperar a vaga nem por esgotar tentativas do provedor: continua na fila até sair, ser substituída, recusada pelo provedor ou a conta ser excluída. Enquanto espera o primeiro envio, o token não autoriza troca; sua validade de uma hora começa no envio. Se uma tentativa já feita tiver resposta perdida e a próxima ocorrer depois do vencimento, um token novo substitui o anterior e recebe outra chave de envio. Um token apagado por troca de senha ou uso nunca é recriado. Assim, após resposta perdida e espera longa, podem chegar duas mensagens: a primeira já não vale.

## Ordem da trava do aviso

Ao tomar um aviso, o serviço escolhe uma candidata sem travar a fila, trava a conta e só então tenta reservar a linha. A elegibilidade e a posse da linha são conferidas de novo sob a trava; se outra execução a tomou, a busca continua. A espera pela conta dura até 1,5 segundo; se ela estiver presa, a candidata é pulada neste passe. Ao enfileirar e ao preparar o link de recuperação, a conta também é travada antes das linhas da fila e do link. A exclusão final já toma a conta antes de apagar a fila. Antes do envio de um aviso genérico, o serviço confere de novo se a conta continua ativa.

- **Ameaça:** a exclusão final e a entrega do aviso segurarem cada uma a trava que a outra precisa.
- **Motivo:** a mesma ordem de travas impede esse ciclo sem mudar o que é excluído nem enviar um aviso sem a conferência.
A exclusão final apaga a fila do titular antes de apagar a conta: ao soltar uma mensagem de recuperação, a chave estrangeira também modifica o link, e a cascata na ordem inversa criava um ciclo. A confirmação, a troca e a disputa de endereço também tomam primeiro a conta. Ao preparar um link ou conferir o aviso antes do envio, a espera pela conta tem o mesmo teto de 1,5 segundo; se vencer, o envio espera um minuto sem gastar tentativa. Em um passe, uma conta ocupada é pulada por titular, não apenas pela mensagem. A conferência final de um aviso genérico também verifica se o endereço ainda pertence ao titular; avisos de segurança continuam disponíveis durante a suspensão.

- **Limite:** a candidata pulada fica para outro passe; a reserva continua usando `SKIP LOCKED` para a linha da fila. A conferência da suspensão antecede o envio, mas não mantém uma transação aberta durante a chamada ao provedor: uma suspensão posterior à conferência pode concorrer com o envio.
