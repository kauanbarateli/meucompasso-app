# `@app/conexoes`

Autoriza contas de serviços externos, mantém as permissões concedidas e revoga a conexão a pedido da pessoa. Cada serviço entra como um `Provedor`, com seu autorizador e a função que apaga a cópia local.

| Porta | Promete |
|---|---|
| `dominio.ts` | Situações, passagens, uso do conteúdo e alcance concedido. |
| `contrato.ts` | Consultas `contasConectadas` e `calendariosDoGoogle`, comandos `desconectarServico` e `escolherCalendarioDoGoogle`, limites e resultados de autorização. |
| `interface.tsx` | Seção de Ajustes com concessões, situação, reconexão, desconexão, escolha imediata dos calendários do Google e uma propriedade genérica para detalhes de serviços montados pela aplicação. |
| `contrato.ts` | Consultas `contasConectadas`, `calendariosDoGoogle` e `eventosDoGoogle`, comandos `desconectarServico`, `desligarAgendaDoGoogle` e `escolherCalendarioDoGoogle`, limites e resultados de autorização. |
| `interface.tsx` | Seção de Ajustes com concessões, situação, reconexão, desconexão e escolha imediata dos calendários do Google. |
| `servidor.ts` | `criarConexoes`, autorização, trabalhos, exportação, exclusão e conferência da geração da cópia. |
| `lib/estado-da-conexao.tsx` | O mesmo desenho, nome e frase para o estado de qualquer conexão. O estado sai do que a consulta já traz: não há hora de nova tentativa, limite do serviço nem registro de conta já desconectada. |

- Cada titular pode conectar até três contas Google; pedidos novos reservam vagas por dez minutos e reconexões não usam vaga extra.
- A autorização usa PKCE e um pedido de dez minutos vinculado ao titular, serviço e sessão. Cada pedido vale para um retorno. A mesma identidade tem uma conexão por titular e serviço.
- A credencial cifrada só passa pela porta de segredos. Uma credencial atribuída a uma identidade vai para a conexão em uso ou fica no cofre até revogar. A consulta, o recibo e a exportação carregam os dados que a pessoa pode ver.
- A cópia dos dados pagina as conexões e os calendários do titular com suas escolhas. O identificador externo dos calendários fica fora para evitar correlação entre contas. A leitura usa o filtro do titular e a política por linha; conexões e calendários têm retratos separados. As conexões incluem situação e datas. As permissões concedidas saem no mesmo retrato da conexão. A página usa o nome do serviço e de cada permissão fornecido pelo provedor cadastrado. Pedidos em curso, fila de revogação e credenciais permanecem no serviço. O identificador externo é usado para vincular a conta ao serviço e fica fora do pacote para evitar correlacionar contas pelo identificador.
- A renovação corre na fila, com um trabalho vivo por conexão e tipo, garantido pelo banco. Falha temporária guarda a última atualização. Autorização perdida esconde a cópia e agenda seu apagamento em 30 dias.
- Desligar a Agenda cancela consultas, apaga a cópia local e preserva a concessão no Google e os outros serviços.
- Desconectar cancela pedidos e trabalhos e impede novas gravações da origem. Até o serviço confirmar a revogação, a conexão aparece como Desconectando. Sem confirmação, a fila agenda nova tentativa com espera de até seis horas.
- Cada calendário do Google começa desmarcado. A atualização da lista conserva a escolha pelo identificador do calendário e remove os que saíram da origem. Os calendários escolhidos têm eventos sincronizados por cursor e fila independentes. Séries com término incerto só são apagadas após consulta à primeira ocorrência; falha conserva a série para outra tentativa. Quando vence o prazo da cópia, saem os nomes e ficam as escolhas dos calendários selecionados para a reconexão. Desconectar remove a cópia e as escolhas.
- Ao consultar a cópia, `geracaoDoConteudo` confere a permissão na transação da leitura. `publicarConteudo` exige a geração e a permissão da leitura que iniciou a chamada, na transação da gravação.
- `comAcessoDoConector` só entrega o acesso na função que chama a origem. `informarOcorrencia` confere a geração antes de marcar perda de autorização ou falha temporária.
- Para excluir a conta, após a suspensão e no fim do prazo, chame `prepararExclusao` numa transação que possa confirmar. Ela devolve falso enquanto a fila tiver revogações a confirmar dentro do prazo. A proposta de sete dias no ADR 0034 limita essa espera. `dadosDaConta.excluirDoTitular` recusa excluir antes da conclusão dessa etapa. A consulta e a desconexão são só do aplicativo (`soNoAplicativo`, ADR 0029): para cliente de fora elas não existem.

A configuração de servidor `CONEXOES_CHAVES` é uma lista `número:base64` de chaves de 32 bytes. A primeira cifra o que for gravado. O procedimento de troca e os limites estão no [ADR 0034](../../docs/adr/0034-conexoes-de-servico.md).

O ClickUp não pede configuração: cada pessoa conecta com a chave pessoal dela, que é apagada na hora ao desconectar ([ADR 0140](../../docs/adr/0140-clickup-pela-chave-da-pessoa.md)). No app de Mac ela é colada ali mesmo, por canal privado da ponte ([ADR 0145](../../docs/adr/0145-chave-do-clickup-dentro-do-aplicativo.md)).

Para habilitar Google, configure também `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`. A identidade é validada na resposta da troca de código. A revogação do Google vale para a autorização da identidade no projeto OAuth, como descreve o [ADR 0043](../../docs/adr/0043-conexao-e-calendarios-do-google.md).

Testes de regra em `modules/conexoes/tests`. A autorização, a renovação, a desconexão e o isolamento passam pela API em `apps/web/tests/conexoes`, com Postgres local e provedores simulados, incluindo o Google.

No pacote do Mac, a seção de Ajustes orienta a abrir o navegador para conectar um serviço. A abertura do provedor e o retorno da autorização usam a sessão web.

No navegador, rode `pnpm --filter @app/web conexoes:testar` pela fila. `CAPTURAS=1` habilita a matriz e grava as imagens de aprovação em `test-results/capturas/FN-07`, com metadados em `test-results/capturas/indice.json`. O consentimento de teste depende da configuração sintética `CONEXOES_CHAVES` e não faz chamadas externas.

O roteiro da Agenda Google fica em `apps/web/roteiro-conexoes/google.spec.ts`. Ele grava as capturas em `test-results/capturas-mc09-01`.

A sincronização de eventos recebe uma página por trabalho e guarda a geração em área transitória isolada por titular. A cópia publicada e o cursor só mudam quando a última página chega; desligar a Agenda apaga também a carga transitória.

A cópia guarda o identificador comum do convite, horário original, local, link HTTPS sem credenciais, resposta própria e, de cada participante, somente nome, endereço e resposta. A lista pode estar incompleta. Esses dados acompanham a retenção e a exclusão do evento; a resposta de disponibilidade isolada não os expõe.

Para os avisos de compromisso, `eventosGoogleDoIntervalo` e `calendariosGoogleLidos` leem, no trabalho, só de conta ativa, com a permissão de eventos ligada e calendário visível. `aoMudarEventos`, opcional, é chamada na transação que publica uma leitura com mudança.

A falha de um calendário tem espera própria e não segura os outros; o atraso aparece em Conexões com o nome e desde quando, e reconectar recomeça só os calendários daquela conta ([ADR 0069](../../docs/adr/0069-sincronizacao-google-por-calendario.md)).

A leitura do Gmail é uma permissão restrita opcional, pedida por conta depois da conexão e desligada por padrão na composição. Recusar não troca a Agenda; desligar o Gmail bloqueia apenas essa leitura localmente e não revoga a autorização do Google. Nesta etapa há somente simulador.
`eventosGoogleDoCalendarioParaTranscricao` lê eventos de um calendário da própria conta com conexão e permissão ativas, sem consultar a escolha de visibilidade. Só deve ser usada após a montagem conferir a regra de envio. A montagem pode informar outra finalidade ativa por `precisaDeEventos`: nesse caso, ocultar o calendário não apaga nem interrompe sua sincronização.
A permissão de fotos é independente e só aparece no provedor sintético. A autorização de fotos usa um alcance separado; a autorização inicial da Agenda não o solicita. A consulta de foto só para o aplicativo confere titular, conta visível na Agenda, permissão, calendário, participante e geração antes e depois da leitura. Entrega somente bytes PNG ou JPEG limitados, nunca endereço da origem. Desligar ou desconectar impede respostas em curso; o serviço não guarda cópia das fotos.
Eventos copiados antes da classificação de recursos conservam os participantes no banco, mas não os apresentam nem usam para fotos até a próxima leitura completa; páginas transitórias antigas são invalidadas.
A permissão opcional `consultar_drive` só é solicitada por uma reconexão explícita com finalidade Drive. O pedido usa o identificador permanente da conexão como dica, mas o retorno continua exigindo identidade verificada. `desligarDriveDoGoogle` suspende apenas essa permissão e muda a geração, preservando a Agenda. O seletor vincula o estado à sessão, ao titular e à conexão por dez minutos, confere os arquivos com a credencial verificada e consome o estado na transação que grava as referências. A consulta busca os nomes na origem; o registro de tipos vinculáveis permite associar os arquivos selecionados a projetos. O fluxo por seleção não lista o Drive inteiro nem unidades compartilhadas. De cada arquivo ficam o identificador, a conexão e a situação, sem nome nem conteúdo; desconectada a conta, fica um resumo dela por titular, para religar quando ela voltar (ADR 0103). Acesso vencido ou recusado é renovado sem derrubar a conta. O comportamento real da seleção depende de prova com uma conta autorizada pelo responsável.

A navegação ampla usa a permissão separada `consultar_drive_amplo` e fica desligada até `GOOGLE_DRIVE_AMPLO=sim`; só habilite a configuração depois da aprovação do Google para o escopo restrito. A pessoa autoriza por conexão no primeiro uso, e a recusa preserva a Agenda. Sem essa configuração, a lista e a busca abrangem apenas os arquivos escolhidos. A tela também é montada no Mac com rede; a autorização e a seleção inicial são feitas no navegador. Os testes novos aguardam execução na prova do GitHub.
Os eventos vão à cópia do Mac pela visão `sync_google_event_records` e são lidos pela porta `local.ts`. Todo caminho que grava ou apaga um evento o anota no diário, por `lib/diario-google.ts` ([ADR 0111](../../docs/adr/0111-agenda-sem-internet.md)).

A autorização incremental da Agenda pede `calendar.events.owned` somente ao iniciar escrita. Sua recusa preserva as permissões de leitura. A cópia registra se o calendário é próprio, a etag e as permissões do evento; ela não inclui a descrição do Google. Ao retirar a Agenda, a autorização de escrita também é desligada. Teste: `apps/web/tests/conexoes/agenda-escrita.banco.test.ts`.
A tela mostra as permissões concedidas por conta e explica a diferença entre vínculo e cópia quando há conta Google conectada. Na escolha do Google Drive, a pessoa pode vincular o original ou pedir uma cópia independente, confirmar o cuidado com contas de organização ou desconhecidas e escolher PDF ou formato editável quando houver conversão. A tela consulta as cópias no serviço enquanto houver trabalho, mostra o motivo das falhas, repete o mesmo pedido quando não recebe resposta e permite tentar novamente após uma falha com nova consulta da origem. Cancelar usa o comando próprio da cópia e preserva uma publicação que tenha terminado nesse intervalo. Os roteiros de web e Mac usam somente dados sintéticos; aguardam execução na prova integrada.

O envio do Gmail tem finalidade e permissão próprias, pedidas por conta na primeira escolha, sem retirar a leitura quando recusadas. A composição instala apenas o simulador; a aprovação e a prova do Google real dependem do responsável.
Vínculos do Google Drive ficam fora da busca geral até haver consulta à origem fora da transação; a busca do Drive permanece disponível na origem.

No app local do Mac, `local.ts` guarda só o número da conta, o nome dela e as permissões. Conectar é `conectarPorChave`, fora dos comandos: a chave segue para o aparelho, que a testa e a guarda. Desconectar apaga a chave antes de desligar a conta ([ADR 0153](../../docs/adr/0153-clickup-no-app-local.md)).
