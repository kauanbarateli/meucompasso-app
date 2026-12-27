# Agenda

Calcula a semana de eventos próprios a partir do dia civil e do fuso da conta. A série mantém uma regra e usa o dia originalmente previsto para identificar cada exceção, inclusive quando ela vai para outra semana.

- `dominio.ts` calcula a semana, recorta os compromissos em cada dia e distribui os horários simultâneos. A resposta traz as primeiras 500 ocorrências em ordem de horário e avisa quando houver mais.
- Compromissos com hora mantêm a hora de parede no fuso da série e têm duração em minutos corridos. Uma hora pulada avança pela duração do salto. Uma hora repetida usa a primeira ocorrência. Dia inteiro acompanha o dia civil da grade. Início é inclusivo e fim é exclusivo.
- A semana começa na segunda. A repetição semanal considera os dias escolhidos a partir da data inicial. A mensal só aparece nos meses que têm aquele dia. O término da repetição é inclusivo e precisa permitir pelo menos uma ocorrência.
- Uma exceção substitui ou cancela uma ocorrência. Editar ou mover Todos limpa as exceções. Mover a série desloca os dias semanais e a data de término junto com o início. Excluir Todos tira a série e suas ocorrências da semana.
- Série de origem externa (RRULE, EXDATE e RDATE) se expande por `expandirSerie`, que mantém a hora de parede no fuso da série, omite a ocorrência original que tem instância própria, respeita o teto pedido e nunca lança: repetição que não dá para calcular vira a primeira vez só, marcada em `regraDesconhecida`. `chaveDaOcorrenciaOriginal` dá a mesma chave para juntar exceções e contas.

O cálculo da semana, a interseção de intervalos e a distribuição em colunas foram adaptados de `calendar-projections.ts` do Segundo Cérebro, revisão `61a4f73d`. A escala e a ocupação das colunas seguem o ticket atual. Os testes usam o fuso por parâmetro e exemplos definidos para esta Agenda.

Teste de regra com `pnpm vitest run modules/agenda/tests/semana.test.ts`.

A consulta `semanaDaAgenda` usa o dia da conta quando `date` fica vazio. `detalheDoEvento` devolve a definição e sua versão. Os comandos entram por `contrato.ts` e `servidor.ts`, com capacidades `agenda.ler` e `agenda.escrever`.

Uma linha por evento em `agenda_events` guarda a definição inteira. Os comandos comparam título, local, descrição e categoria separadamente. `quando` reúne dia, hora, duração, fuso e repetição. A edição abre com os dados do detalhe recém-lido. O cliente usa `quandoDoEvento` para montar o valor visto e o novo com os dias semanais na mesma ordem. Ao mudar a data, os dias sugeridos acompanham o deslocamento até serem escolhidos manualmente.

`editarOcorrencia` manda o `quando` visto e um campo `exception_AAAA_MM_DD` para o dia original. Um objeto com `replacement: null` cancela aquele dia e um valor nulo retira a exceção. Datas distintas podem mudar em paralelo. Cada série admite até 100 exceções.

Para aplicar Todos, o comando envia `exceptions_version` com a versão retornada pelo detalhe em `seen` e nulo em `next`. Assim, uma exceção criada ou alterada depois da leitura exige nova confirmação. A janela deve informar quantas exceções serão retiradas de forma definitiva.

`excluirEvento` envia a versão vista em `delete_version` e nulo em `next`. A exclusão grava data e canal e tira o evento das consultas. É possível restaurar por 30 dias. A restauração confere a versão da exclusão e repõe a mesma série e suas exceções. A limpeza remove as linhas vencidas. Excluir a conta remove seus registros ativos e excluídos.

A reserva tem duração e horário próprios. Sua definição guarda o identificador da tarefa e o horário. A porta de Tarefas fornece o título atual. Concluir mantém a reserva. Excluir a tarefa a esconde, e restaurar devolve a reserva no mesmo horário. Mover a reserva preserva o prazo e a versão da tarefa. A casca registra a ação **Reservar tempo** e o bloco da Agenda no Painel, que mostra a semana e até três compromissos próximos.

Teste de banco com `pnpm vitest run apps/web/tests/agenda.banco.test.ts apps/web/tests/reserva.banco.test.ts apps/web/tests/isolamento.banco.test.ts`.

O Mac monta os mesmos registros de `@app/agenda/interface` no menu, no Painel e nas ações da tarefa. A Agenda usa a ponte e precisa de rede para ler e gravar. Se a conexão cai, a janela aberta conserva o rascunho em memória.

Uma criação de evento sem recibo fica em memória enquanto o cliente da conta está montado. Fechar a janela relê a semana, e reabrir recupera o rascunho e o pedido original para confirmar o envio.

Enquanto o cliente da conta está montado, a Agenda reaproveita o envelope de uma reserva sem recibo, mesmo se a janela fechar. Ao abrir de novo depois de recarregar, a janela consulta os horários já gravados e pede confirmação antes de reservar outro.

A cópia da conta inclui compromissos e reservas no retrato da Agenda. **Ameaça:** uma leitura sem filtro pode revelar compromissos de outra conta. **Motivo:** a projeção filtra o titular e usa a política por linha. **Limite:** a exportação legada materializa os registros da Agenda antes de montar as páginas; ela não garante o mesmo instante que os outros tipos.

A consulta agendaDoSeuDia retorna até seis compromissos distintos ainda não encerrados.

Sem internet, o Mac lê a semana, o Painel, o Seu dia e os detalhes pela porta `local.ts`, sobre a cópia, e guarda na fila a criação, a edição, a mudança de horário e a exclusão de eventos e reservas. A janela e o que se perde estão no [ADR 0111](../../docs/adr/0111-agenda-sem-internet.md).

A semana e o Painel leem eventos Google pela porta de Conexões. A projeção expande séries em um ponto, substitui originais pelas exceções e junta somente identidades e ocorrências iguais. A porta de Conexões expande as séries para sessões sem detalhes e devolve somente a união dos intervalos ocupados, sem identificadores nem conteúdo. Quando uma regra detalhada não puder ser calculada, a semana avisa. O detalhe relê as origens autorizadas antes de mostrar participantes ou links. O filtro de contas e a categoria local são guardados por titular, incluídos na exportação e removidos na exclusão da conta; ocultar uma origem retira seus dados antes de reunir os convites. A escolha do filtro aparece imediatamente e prevalece sobre leituras antigas até chegar a versão confirmada; uma recusa explícita restaura o filtro anterior e avisa.
As janelas de criação e edição de compromissos usam a peça comum de rascunho protegido da casca web. Se a versão mudou, a pessoa compara antes de escolher. Reserva, movimento e confirmação não entram no rascunho.
Retomar um rascunho nunca grava por cima de algo que mudou depois dele: o evento mudado abre comparação, e o rascunho de evento novo guarda o identificador dele. Se o evento já está na Agenda, a janela avisa e não grava; se foi excluído, a criação usa outro identificador. O evento repetido tem um rascunho por dia, e o primeiro dia da série usa a chave do evento: o que foi escrito antes de ele passar a repetir continua a ser oferecido. Fechar um evento novo escrito e não guardado (sem proteção, com oferta aberta ou com falha ao gravar) pergunta antes.
Para os avisos, `compromissosDaAgenda` entrega eventos próprios e reservas de tarefa aberta, com hora, num intervalo; `compromissosDosConvites` junta os convites das contas por identificador e ocorrência original, sem cancelado, recusado em todas nem dia inteiro.

A porta `ocorrenciaAutorizadaParaTranscricao` confirma apenas existência e versão depois de a fonte verificar a regra daquele calendário. A montagem fornece as fontes; a escolha de visibilidade da Agenda não autoriza nem desautoriza o envio.

A Agenda conectada propõe criação, alteração e exclusão de eventos da própria conta ao ciclo de operação externa confirmada (ADR 0113). A alteração usa etag e apenas os campos escolhidos; convidados e dados de repetição não são reenviados. A escrita pede autorização adicional e exige rede também no Mac. O texto anterior da descrição é lido ao vivo e não é guardado; enquanto a proposta está aberta, a nova descrição escolhida pode ficar no conteúdo transitório da operação. O simulador é o único transporte de escrita ligado nesta entrega. Testes: `apps/web/tests/agenda-descricao-google.banco.test.ts` e `packages/conectores/tests/google-escrita.test.ts`.
A Agenda e o Painel mostram iniciais enquanto buscam fotos autorizadas da origem que fornece o evento exibido. A tela solicita somente participantes visíveis, limita chamadas simultâneas e descarta respostas atrasadas; as imagens ficam temporariamente na memória da tela e não entram na cópia local do Mac.

No detalhe conectado, a casca registra a ação: com transcrição da ocorrência, abre a reunião; sem transcrição confirmada, cria uma nota com o título. Enquanto a leitura falha ou aguarda, nenhuma ação aparece; Reuniões desligado permite criar nota diretamente, e “Ocupado” não oferece ação.
