# MC02-01 · provas das correções (COR3, COR4, PONTE, COR5 e COR6)

## Ponto → teste → resultado

"Guarda" são as travas de `apps/mac/tests`, com programas de mentira no lugar de Docker e compilação: `instalacao.test.ts`, `instalacao-atualizacao.test.ts`, `instalacao-recuperacao`, `-versao-nova`, `-retomada`, `-operacao` e `-servico.test.ts`, `troca/*.test.ts`, um por fatia de cenário, com os ajudantes em `instalacao-de-mentira.ts`. "Instalação N" e "atualização N" são as etapas de `instalacao-real` e `atualizacao-real`, no Docker.

| Ponto | Teste | Resultado |
|---|---|---|
| COR3-1 falha depois de parar religa a anterior; três linhas, sem rastro | guarda: "falha na migração…", "falha ao trocar o app…", "se a versão anterior não voltar…", "o serviço anterior nem chega a parar"; atualização 6 e 7 | passa |
| COR3-1 registro sem dado da pessoa | `infra/banco/tests/erro-de-migracao.test.ts` | passa |
| COR3-2 o que dá para fazer antes de parar, antes | guarda: "compila e confere antes de parar o serviço…" | passa |
| COR3-3 cópia mais antiga recusada, sem forçar | guarda: "banco com migração…: recusa antes de compilar ou parar"; atualização 12 | passa |
| COR3-4 cópia do banco antes de migrar, duas guardadas | guarda: "sem migração a aplicar…", "copia o banco antes de migrar…", "se a cópia falhar…"; atualização 4, 6, 10 e 13 (volta pelo comando do README) | passa |
| COR3-5 e P8 identificador por destino | guarda: "fora do destino padrão…", "remover não apaga os dados de um identificador que outro app instalado usa"; `lugar.test.ts`; instalação 8 (remove A, B continua com sessão e dados) | passa |
| P1 serviço em versão própria, fora da cópia | guarda: "o serviço roda de uma versão dentro da pasta de dados…", "guarda a versão atual e a anterior…"; atualização 11 (cópia apagada, serviço religado) | passa |
| P1 contraprova: erro de sintaxe no `layout.tsx` | atualização 8, com o app aberto e as tarefas | passa |
| P1 contraprova: Ctrl-C durante a compilação | guarda: "Ctrl-C na compilação…"; atualização 9, com o app aberto e as tarefas | passa |
| P2 porta nova só no fim | guarda: "falha na migração…" (troca a porta, falha e confere a do recibo) e "o recibo muda uma vez só, no fim". A citada antes, "PORTA nova só entra no recibo quando a troca termina", passa mesmo com a porta gravada cedo | passa |
| P3 segundo Ctrl-C e Terminal fechado | guarda: "um segundo Ctrl-C…", "instalação cortada no meio…", "app apagado à mão…" | passa |
| P4 valor vazio | guarda: "trata recibo sem valor como ilegível…" | passa |
| P5 link quebrado | guarda: "link quebrado … é recusado e fica onde está" | passa |
| P6 contêiner sumido, volume no lugar | guarda: "sem o contêiner, remover diz…", "com --apagar-dados…"; instalação 6 | passa |
| P7 resposta da conta anterior | `ClienteDaAPITests`: `testRespostaDaContaAnteriorNaoChegaDepoisDaNova`, `testDuasContasNaoChegamAMesmaTela` | passa |
| Cuidado: o recibo compara o identificador dele | guarda: "não aceita recibo que aponte para o identificador do app de verdade", "avisa que o recibo é de antes do identificador por destino" | passa |
| Cuidado: cópia do banco cortada | guarda: "Ctrl-C no meio da cópia…", "com --apagar-dados, apaga também o volume e as cópias" | passa |
| Portas (item 5 da tarefa anterior) | `packages/testes/tests/portas.test.ts` | passa |

O vermelho antes de cada correção foi visto nos testes de guarda e em Swift. As etapas no Docker não foram rodadas contra o código antigo.

## PONTE

| Ponto | Teste | Resultado |
|---|---|---|
| Retomada do envio no app | `retomada.spec.ts` no pacote do Mac, sem pular (13 casos falhavam); `packages/cliente/tests/mac.test.ts`; `PonteTests`, `ClienteDaAPITests`, `CascaTests`; ensaio com janela "recarregada com o envio sem recibo, confirma a tarefa em vez de criar outra" | passa |
| Foco da caixa, intermitente | `painel.spec.ts`: o evento de fechar chega um quadro depois e devolve o foco. Com dois quadros forçados depois do Tab, 20 de 40 falhavam; com a espera pelo fim do fechamento, 100 de 100 passam | passa |

## COR5

| Ponto | Teste | Resultado |
|---|---|---|
| A migrado e com falha depois | guarda: "migrado e com falha depois…", "…restaura a cópia de antes…", "se a restauração também falhar…", "nunca diz que nada foi perdido sem ter conferido"; atualização 6c, no Postgres | passa |
| B troca cortada | substituída pela COR6, abaixo | passa |
| C remover conserva | guarda: os casos de "remover" e de "--apagar-dados"; instalação 6 e 8; atualização 14 | passa |
| D cópias | guarda: "nenhuma cópia sai enquanto a atualização não termina bem…"; atualização 6b | passa |
| E recibo por último | substituída pela COR6: o recibo fecha antes de o serviço subir | — |
| F sessão própria e sinais | guarda: "o serviço fica em sessão própria…", "…obedece a TERM, INT, HUP", "um serviço que ignora TERM…" | passa |
| G telemetria desligada | guarda: "compila e serve com a telemetria do Next desligada" | passa |
| Nome do app | medido, sem mudança: a API do Finder e os metadados do Spotlight dão o nome de `produto.json` em pt-BR, e o Dock, com um app mínimo de mesma estrutura, também | — |

A conferência da versão anterior roda sobre uma cópia descartável do banco, e não em uma transação desfeita: a versão instalada só fala HTTP e grava por conta própria.

Fora do repositório, uma vez: instalação feita por 75c1254, atualizada com estes scripts em destino, dados e portas próprios. Uma falha provocada religou a anterior depois de conferida; a atualização manteve as 4 tarefas; remover conservou, instalar trouxe de volta e apagar não deixou volume.

## COR6

| Ponto | Teste | Resultado |
|---|---|---|
| 1 porta real só depois do recibo, versão nova provada no banco migrado (G2) | guarda: "a porta real só abre depois do recibo…", "a versão nova que não entra nunca chega à porta real…" | passa |
| 2 depois do recibo não há volta | guarda: "a porta real que não sobe não desfaz nada…"; atualização 13d | passa |
| 3 o diário sai por último e guarda a cópia | guarda: "o diário guarda a cópia antes de migrar…", "terminar uma atualização cortada usa a cópia de antes dela…" | passa |
| 4 com migração começada, `abrir.sh` não adivinha (G1) | guarda: "com a migração começada, abrir.sh não liga nada…", "cortada sem migração, abrir.sh desfaz a troca…"; atualização 13b | passa |
| M1 processo no recibo ao nascer | guarda: "Ctrl-C no abrir.sh…", "um serviço da versão instalada que o recibo não conhece…" | passa |
| B1 uma trava só | guarda: os três casos de outra operação rodando | passa |
| B2 corte entre o DROP e o RENAME | atualização 13c, no Postgres | passa |
| B3 limpeza não encerra programa alheio | guarda: "a limpeza do teste não encerra programa alheio…" | passa |
| B4 arquivos de fronteiras e partes | guarda: "há um arquivo de fronteiras para cada fatia de cada cenário…" | passa |
| segunda conferência em encerrar | guarda: "avisado, o processo que virou outro comando não leva KILL"; sem as linhas dela, falha | passa |
| Fronteiras, com migração pendente | guarda: TERM e KILL, na ida, na volta e na retomada, um arquivo por fatia de cenário; depois de cada corte roda o comando que a tela mandou e confere app, serviço, recibo, banco e tarefas. Com os scripts de edbeba8, a parte 1 falha nos quatro casos | passa |

**Onde se corta.** Uma passagem sem corte anota um ponto a cada vez que muda o que um corte deixaria para trás: os arquivos, o banco de mentira, os serviços no ar e, no TERM, as variáveis que a arrumação lê. Cada ponto é cortado uma vez. Dois comandos seguidos com o mesmo estado contam como o mesmo corte; ninguém escolhe pontos à mão. Comandos dentro de `$(…)` e de encadeamentos não recebem corte, como antes.

## Última rodada, da COR6

| Verificação | Resultado |
|---|---|
| `pnpm verificar` | 1677 passam, 37 pulados, em 174 s |
| os 37 pulados | instalação (9, passam na linha abaixo), atualização (19, idem), janela (8) e a medição do tempo do cadastro (1, só com `MEDIR_CADASTRO`) |
| ensaio de instalação, 9 etapas | passa |
| ensaio de atualização, 19 etapas | passa |
| cortes nas fronteiras | 96: na ida, 30 com TERM e 26 com KILL; na volta, 21 e 19 |

Os ensaios no Docker rodaram antes do último commit dos scripts, que só muda quantos passos as esperas contam.

Ensaio com janela, `swift test` e os dois roteiros **não rodaram nesta rodada**: o app nativo, a ponte e as telas não mudaram. A última medida deles é a de d60e99e: 8 de 8, passa, web 172 (89 pulados) e Mac 104 (72 pulados).

## Não medido

- Nenhum ensaio passou pela instalação de verdade em `~/Applications`.
- O desenho do Finder, do Dock e do Spotlight na tela não foi visto.
- Um `KILL` no `instalar.sh` deixa vivos a compilação, a migração ou o `pg_restore` que ele tinha mandado rodar, e eles não seguram a trava. Rodar de novo com um deles no ar não foi medido.
- Corte durante a migração ou a restauração de verdade, no Postgres: os ensaios cortam antes ou depois delas.
- O Chaveiro ainda não é usado; quando for (MC02-02), o serviço dele deve sair do identificador do app.
