# Resumo do widget, v1

Um envelope em JSON contém a marca da conta e o resumo mínimo. A marca, também guardada em arquivo separado, precisa coincidir com a do envelope; sem ela, com outra conta, prazo vencido ou versão desconhecida, o widget fica vazio. As datas são segundos a partir de 1º de janeiro de 2001, no formato padrão de `JSONEncoder` do Swift. O app escreve por troca atômica e apaga a marca antes de retirar o resumo. O campo `next` usa o mesmo formato da barra: `null`, `sem_internet`, ou `{start, title, copied?}`, com `copied` somente na leitura sem rede.

Por padrão, o arquivo contém só contagens. Títulos de tarefas e de compromisso próprio só entram por escolha neste Mac; dados financeiros, itens do Cofre e títulos de reuniões externas não têm campo neste contrato. O widget não abre a cópia nem a fila e não fala com o serviço.
