# Avisos: a ocorrência é o horário de parede, e a fila relê antes de tocar

**Proposta.** Cada ocorrência é identificada pelo item e pelo horário de parede pedido (prazo, hora e antecedência), e não pelo instante. Trocar o fuso muda o instante da mesma ocorrência, e por isso o que já tocou não toca de novo; mudar o prazo cria outra e cancela a que não tocou. O trabalho agendado leva só o identificador: na hora, o item, a escolha, a preferência e o fuso são lidos de novo, e o que foi agendado não vale como prova.

Avisos não usa outro módulo. Quem tem prazo implementa a fonte que ele define, e o aplicativo liga as duas portas; a mudança chega pelo [acompanhamento](../../packages/servidor/README.md) que o comando grava na mesma transação. Importar Tarefas seria uma relação nova por tipo de aviso, e Agenda e Finanças ainda vão entrar.

A central calcula pelo relógio o que já venceu, sem esperar a fila. Pela [fila no banco](0021-fila-no-banco.md), um trabalho com hora marcada pode atrasar quando ninguém usa o produto: a central não sofre, mas um canal que parta dela, como o alerta do Mac e o e-mail, sai com o mesmo atraso.
