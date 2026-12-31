# Fila cifrada de tarefas no Mac

O motor TypeScript de `@app/sync` continua decidindo a ordem, as versões, o reenvio
e as recusas. O Mac usa a API de recebimento e envia cada envelope pelo ponto de
comandos já compartilhado com o navegador. O identificador da operação permanece
o mesmo até o recibo. Uma recusa por regra guarda o texto para correção.

A parte nativa aceita somente pedidos da página principal da conta em uso. Ela
confere a conta e a janela antes de abrir o armazém, e o recebimento passa pela
mesma validação de campos da cópia. A sessão, os tokens e o material do Chaveiro
ficam no Swift.

O SQLite guarda as linhas em AES-GCM com a chave da geração e dados autenticados
que incluem o titular, a tabela e o identificador opaco. Em uma transação entram
a fila, os registros da cópia, o preparo e os marcos afetados. O registro que
a pessoa vê é a cópia confirmada composta com as operações ainda na fila. A
revisão permite ao motor verificar se a transação que leu ainda é a vigente
antes de aplicar mudanças. Depois de uma resposta local perdida, o motor relê a
revisão e as linhas antes de tentar outra transação.

Ao abrir, gravar, voltar ao foco ou reconectar, o ciclo chama o motor. Parado
sem mudanças, espera no máximo uma hora e usa a janela comum descrita no ADR 0084.
O aceite pendente pausa o ciclo. Uma indisponibilidade usa espera crescente.

A geração anterior conserva seu armazém quando há comandos pendentes ou a
contagem não pode ser lida. Preparar outra cópia nunca confirma nem apaga os
comandos da geração que perdeu acesso à chave.
