# Fila de envio dos e-mails da conta

Confirmado em 27/12/2026 para o envio com simulador. Domínio e provedor não estão escolhidos.

## Decisão

As mensagens do login saem por uma fila própria, `identity.email_outbox`, atrás de `packages/servidor/email.ts`. O provedor entra pela porta `packages/conectores/email.ts`. Os pontos que pedem um envio continuam chamando `enviar(para, link, …)`.

- **Tabela própria, e não `jobs`.** `jobs` não guarda conteúdo, e o trabalho roda no papel da pessoa, que não alcança o esquema da identidade.
- **O link fica cifrado na fila.** AES-256-GCM, com chave derivada do segredo das sessões, presa à linha e ao titular. A linha é apagada ao sair, ao ser recusada ou desistida; a que vence some na limpeza diária.
- **A mesma mensagem em toda tentativa.** Substitui o que o [ADR 0050](0050-recuperacao-de-senha.md) previa, emitir um link novo a cada repetição: com o link guardado, o provedor reconhece a repetição pela chave e não entrega duas vezes, e não sobram links vivos a mais.
- **Conferido na hora de enviar.** Prazo, dono do endereço, supressão e, na recuperação, se o link ainda vale: troca de senha e exclusão da conta seguram o que estava na fila.
- **Um pedido novo tira o anterior** do mesmo tipo que ainda não saiu. O que já saiu continua valendo, como no ADR 0050.
- **Limite por endereço:** 5 por hora, guardado como resumo com chave. Passado o limite, a mensagem espera a vaga. Não muda a resposta de quem pede, e o que sai vai sempre para o dono do endereço.

## O que se perde

- Queda entre a resposta ao pedido e a gravação na fila: a mensagem não existe, e a pessoa pede outra. A gravação fica depois da resposta para o tempo ser igual com e sem conta.
- Queda entre o provedor aceitar e a linha ser apagada: a mensagem é tentada de novo com a mesma chave. Com um provedor que não reconhece a chave, chegam duas, com o mesmo link.
- Trocar `SESSAO_SEGREDO` descarta o que estava na fila.

## Ainda não existe

- Rota para o provedor avisar devolução e reclamação (`registrarRetorno` é a operação que ela chamará). Depende de saber como o provedor assina o aviso.
- Envio em produção: sem provedor, a produção não monta a fila e não envia nada.
- Aviso de cota a partir de `contagemDoDia`, que é do OP-08.
