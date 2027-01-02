# Cadernos e notas: documento próprio, sem junção por campo

Notas é um módulo sozinho no mapa: não usa outro módulo, e a captura o alcança pelo destino que quem monta registra ([0058](0058-captura-e-destinos-registrados.md)).

**O documento é nosso e tem versão.** JSON com uma lista de blocos: parágrafo, título, subtítulo, citação, código, lista e lista numerada; trechos com negrito, itálico e link (`https`, `http` ou `mailto`). Listas não se aninham. Vale o que está na lista: o serviço recusa o documento inteiro que tenha outra coisa, e quem lê confere de novo antes de mostrar. O editor é um adaptador sobre esse formato; trocá-lo não mexe no que está guardado. O serviço regrava o JSON antes de guardar, e chave repetida ou espaço não passam.

**Limite.** 512 KB em bytes do documento e 10 mil blocos, itens e trechos. O tamanho é medido antes de interpretar o JSON, e a contagem para no primeiro elemento além do limite. A estrutura tem profundidade fixa, sem recursão.

**Corpo do pedido.** O limite geral de `/api/v1` continua em 256 KiB. `criarNota` e `salvarNota` declaram o próprio: o documento vai como texto dentro do envelope, e no pior caso cada byte vira dois, então o teto é o dobro do documento mais 8 KiB. O serviço só lê até o maior teto declarado de quem tem sessão, identifica o comando e recusa o que passa do limite dele. O valor visto do documento não viaja.

**Nota não se junta por campo.** `salvarNota` só grava quem partiu da versão gravada (`versao_antiga`), mesmo que mude outro campo; o que já está igual é aplicado sem gravar. É uma marca do comando, `semJuncao`, no caminho comum. Mover e arquivar continuam por campo. Guardar as duas versões é o MC07-03.

**Sem conteúdo fora da nota.** Título, texto e nome de caderno são sigilosos: não entram em recibo, diário, conflito nem diagnóstico.

**Notas rápidas não é um registro.** É a nota sem caderno: não se exclui nem se renomeia. Uma nota criada para um caderno que não existe mais vai para lá; mover para ele é recusado. Todas as escritas de uma conta passam pela mesma trava, e por isso nenhuma nota fica apontando para caderno excluído fora de Excluídas.

**Excluir caderno é um comando que leva o destino das notas** (Notas rápidas, outro caderno ou Excluídas), na mesma transação. Levar para outro lugar não muda a versão das notas, e quem está escrevendo continua salvando. O caderno fica marcado até a última nota dele sair de Excluídas.

**Excluídas** guarda 30 dias. Restaurar volta ao caderno, ou a Notas rápidas quando ele não existe mais, e a tela diz. Desfazer a conversão de uma captura apaga de vez a nota recém-criada.

**Editor.** ProseMirror, com versão exata e licença copiada, atrás de `modules/notas/lib`: só a tela o usa, e domínio e serviço não o importam. O esquema tem os mesmos blocos do documento guardado, e o que se cola é lido num documento à parte e passa por ele. Tab não é tomado: o teclado sai do texto.

**Salvamento.** Um envio por nota de cada vez, 5 s depois de parar, a cada 30 s sem pausa e ao sair; o que se digita durante o envio vai no seguinte, e sem resposta a mesma operação se repete. O controlador vive na memória da conta, e por isso trocar de nota ou de tela não perde o que não entrou. O editor lê o documento só ao montar.

**Origem.** A linha "Veio de uma captura" é um registro que quem monta entrega à tela, como o detalhe da tarefa: Notas continua sem relação no mapa.

**Cópia do Mac.** Cadernos e notas são dois tipos da cópia ([0081](0081-tipos-da-copia-no-mac.md)), sem o que está em Excluídas. O documento vai até 180 KiB, o que cabe numa página de 700 KB e num envio da fila; acima disso vão o título e a primeira linha, e o texto abre com internet. Excluir um caderno muda notas sem comando próprio: o comando declara quais (`tambemMudam`), e cada uma ganha a sua linha no diário, com numeração seguida, na mesma transação. No Swift, cada um tem o seu formato e entra na mesma tabela das tarefas e dos hábitos.

**Sem rede.** Escrever usa a mesma fila do motor, pelo caminho da captura: o comando é guardado antes de ir à rede e, havendo serviço, vai direto. Caderno e nota dependem um do outro, e por isso com algum deles por sair o próximo entra atrás. Ler usa a cópia com a fila por cima; com serviço, a resposta dele com o que ainda não saiu. O que o serviço recusa fica em "Envio deste Mac", com o texto para copiar; escolher entre as duas versões é o MC07-03. Excluídas precisa de internet.

**Limites aceitos.** Um comando com mais de 199 KB só sai com internet. Depois de um envio direto, a cópia só mostra a mudança na leitura seguinte do serviço. A exportação feita pelo Mac continua só com tarefas.
