# A operação externa mora no serviço, e confirmar é um comando

**Proposta.** O ciclo do [ADR 0020](0020-operacao-externa-confirmada.md) entra por uma porta nova, `packages/servidor/operacoes.ts`, e fala com os provedores por `packages/conectores`. São duas novidades no mapa: a porta, e a relação `servidor → conectores`. O conector só executa uma vez e confere; quem decide se chama, quando confere e o que vale como prova é o serviço.

- **Comandos, e não rotas.** Confirmar, cancelar, encerrar, propor de novo e conferir de novo são comandos do [caminho único](0017-caminho-unico-de-comandos.md), com recibo. O trabalho na fila nasce na mesma transação da confirmação. Propor é uma função da porta: quem propõe é o servidor, na transação dele.
- **A execução fica em `preparar`.** É a única parte de um trabalho em que se chama um serviço de fora, e aqui ela grava, em transações curtas e próprias: "em andamento" precisa estar confirmado no banco antes da chamada. `gravar` não faz nada. Fora deste caso, `preparar` continua sem escrever.
- **A validade conta da proposta.** Os 10 minutos correm de quando o conteúdo foi montado ou de quando a pessoa pediu para conferir de novo, e são conferidos ao confirmar e ao executar. Assim nenhuma confirmação com mais de 10 minutos executa, e ninguém confirma o que foi lido há mais tempo. Contar da confirmação deixaria a conferência ao confirmar sem o que conferir.
- **Confirmação vencida na fila passa por "em andamento".** O diagrama não tem seta de confirmada para proposta. A volta usa as duas que tem, na mesma transação, sem chamar o provedor.
- **Desconexão antes do envio cancela a confirmação.** A operação confirmada pode passar a cancelada somente enquanto `called_at` está vazio; depois do envio, o resultado permanece em dúvida.
- **O banco guarda os saltos.** Um gatilho recusa estado fora de proposta no nascimento, salto que o diagrama não tem, mudança de conta ou provedor, e conteúdo alterado fora de proposta. Ao terminar, ele mesmo apaga o conteúdo.
- **A proposta pode terminar recusada.** É a única seta a mais que a publicação no ClickUp pediu (ADR 0121): a pessoa manda conferir de novo, a releitura descobre que a origem não aceita, e nada foi enviado. Sem confirmação, o banco só aceita com `no_permission`, `list_changed` ou `rejected`.
- **Só envia quem ainda é o dono.** Processo pode congelar antes de gravar "em andamento", ou entre gravar e chamar, e acordar quando o trabalho já é de outro ou a pessoa já confirmou outra vez. A posse do trabalho na fila começa antes de o prazo de início contar, e por isso o prazo sozinho não basta: a fila entrega a quem executa o identificador, a versão e o vencimento da posse (`lib/posse.ts`, fora de `modulo.ts`). A regra é a da tabela abaixo.
- **Sobra uma janela.** Entre essa conferência e o envio, um congelamento ainda deixaria sair um pedido velho, e nada do lado de cá a fecha. Só o provedor fecha, recusando a repetição ou o pedido vencido. Por isso todo pedido leva uma chave única, que reúne a conta do aplicativo, a conta conectada, o destino, a operação e a revisão, para o conector usar a proteção do provedor quando ela existir.
- **Propor de novo espera a mesma soma.** A conferir à mão pode chegar antes de o provedor desistir: cinco consultas falhas bastam. Enquanto não passar a soma do "nada mudou", o serviço recusa `reproporOperacao` com o código `ainda_pode_concluir` e a hora a partir da qual dá; a janela mostra a hora e não oferece o botão. Encerrar é livre, porque não envia nada. Sem prazo declarado pelo conector a soma nunca passa, e só resta encerrar. Depois da soma, mesmo sem prova nenhuma, a pessoa propõe de novo, avisada de conferir antes no serviço. A regra é da operação: uma proposta nova, com outro identificador, não é barrada por ela.
- **A prova é daquele pedido.** `conferir` reconhece o efeito pela chave, dentro da conta conectada. O mesmo identificador de operação em outra conta não prova nada.
- **"Nada mudou" precisa de prazo.** Cada conector declara até quando a origem pode gravar depois que uma chamada sem resposta acaba. A ausência do efeito só prova depois do prazo de início, mais o tempo máximo da chamada, mais esse prazo, contados de "em andamento" gravado; antes disso a operação não volta a proposta. Sem prazo declarado, nunca prova. A soma é feita uma vez, ao gravar "em andamento", e fica na linha: serviço reiniciado com outro limite, ou conector de outra versão, não muda o que já saiu. A bateria mede a gravação mais tardia pelo relógio da origem e reprova o conector que passa do que declara. Ela pega quem declara menos do que a própria origem falsa faz, e não adivinha o que o provedor faz: **a bancada de cada conector tem de representar o pior caso do provedor de verdade.**
- **Ninguém desfaz o que não releu.** Salto decidido a partir de uma leitura, como o da limpeza, relê a linha travada e só vale se o estado e a revisão forem os mesmos. Os dois saltos de um caminho valem juntos ou nenhum.
- **A fila avisa quando desiste.** Na transação que marca o trabalho como falho, o módulo tira a operação dali, pelos saltos do diagrama: a confirmada volta a proposta, porque "em andamento" não chegou a ser gravado e nada saiu; o resto vai para a conferir à mão. Onde não há transação para isso (posse vencida, trabalho cancelado ou apagado), quem lê reconhece pela falta de trabalho vivo, na mesma instrução que lê a operação. O contrato fica em `lib/desistencia.ts`, fora de `modulo.ts`, enquanto um módulo só precisa dele.
- **A janela é só desenho.** Entra por `@app/ui/confirmacao`, com os estilos em `@app/ui/confirmacao.css`, recebe tudo por parâmetro e não fala com o servidor. O nome do provedor, o artigo, o item e o verbo vêm de quem a usa. A operação que termina apaga o conteúdo: depois disso, a janela reaberta só tem o que o histórico guarda.

## Quem pode enviar, e quando

Uma regra só, em `impedimentoDoEnvio`, usada nos dois momentos, com o trabalho e a operação travados e o relógio do banco.

| | Gravar "em andamento" | Chamar o provedor |
|---|---|---|
| Estado | confirmada | em andamento, no instante que o próprio executor gravou |
| Revisão | a que ele leu | a mesma |
| Posse do trabalho | dele, pela versão, com tempo para o início e a chamada (10 s + 30 s) | a mesma, relida |
| Prazo | até 10 minutos da proposta | até 10 s de "em andamento" |
| Falhou a posse | nada é gravado, e o trabalho não conclui | não chama, e a operação fica incerta |
| Falhou o prazo | volta a proposta, sem chamar | não chama, e a operação fica incerta |
| Fim do efeito | gravado na linha (`effect_until`): início, chamada e prazo do conector daquele momento, ou sem limite | lido, nunca recalculado, por quem confere, propõe de novo ou diz a hora |

O vencimento da posse é escrito pela fila, com o relógio de quem a tomou, e comparado aqui com o do banco. O que não depende de relógio nenhum é a versão, relida com o trabalho travado.

Ficou de fora: rota própria para operações, que repetiria sessão, origem, conta da tela e diagnóstico; e nova tentativa automática quando o provedor pede para esperar, que executaria de novo sem a pessoa olhar.
