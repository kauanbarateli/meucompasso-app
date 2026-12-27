# Barra de menus e captura no Mac

**Em construção.** A barra mostra somente a entrada quando não há conta ativa, durante a troca ou com a cópia trancada. O título do próximo compromisso fica oculto por padrão. A casca TypeScript calcula o resumo da conta ativa com a visão do motor, que já reúne cópia e fila, e o envia à barra pela ponte. Swift só conserva o resumo em memória e o apresenta; ele não calcula o resumo nem lê a cópia para a barra. A troca, saída ou bloqueio da conta descartam o resumo antes de qualquer outra ação.

**Ameaça:** mostrar o resumo da conta anterior, ou manter conteúdo visível depois do prazo sem contato. **Motivo:** o pedido leva o titular, a casca nativa recusa outra conta e invalida leituras anteriores em cada transição. **Limite:** a cópia de compromissos sem internet depende de MC11-03; a barra não inventa compromissos quando a Agenda está indisponível.

A barra e a janela de captura são nativas. A casca conserva uma única página enquanto o app está aberto; fechar a janela principal só a esconde. A captura deverá pedir ao motor dessa página para guardar o comando na fila existente, usando o identificador sorteado ao abrir a janela. A janela só fechará depois da confirmação de que o motor guardou; sem resposta em poucos segundos, conservará o texto e avisará. O Swift não grava na fila e não se abre uma segunda página com outro motor.

**Ameaça:** dois motores gravarem operações concorrentes ou uma resposta perdida fazer a pessoa acreditar que o texto foi guardado. **Motivo:** manter um só proprietário da fila e confirmar a guarda. **Limite:** a janela e a ligação à fila pertencem ao passo seguinte; não há medição de tempo de abertura nem prova de foco em outro aplicativo.
