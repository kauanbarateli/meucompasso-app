# O que está guardado

Nada do que foi feito se perdeu. Cada trabalho tem uma marca, que é um nome fixo para abrir aquela versão quando quiser.

- **O aplicativo completo, como está no ar:** `guardado/completo-2026-12`. Site, aplicativo do Mac, contas, sincronização e todas as áreas.
- **O que estava pela metade:** `guardado/em-andamento/`, com 5 trabalhos.
- **O resto:** `guardado/arquivo/`. É o depósito, só para quando algo fizer falta.

As marcas foram criadas em 1º de janeiro de 2027. São 229 e existem só no computador do dono do serviço e na cópia dele. Ainda não foram para o GitHub.

## Em andamento

| Marca | O que é |
| --- | --- |
| `guardado/em-andamento/ms-68` | Movimento das telas. Volta no MS-92. Cuidado: quebra 12 testes de Tarefas |
| `guardado/em-andamento/ms-72` | Aparelhos conectados. Encerrado, porque o novo aplicativo não tem conta |
| `guardado/em-andamento/ms-73` | Pergunta antes de sair da conta. Encerrado pelo mesmo motivo |
| `guardado/em-andamento/ms-74` | Desmarcar tarefa pelo teclado. Já tem o MS-68 dentro. Volta no MS-92 |
| `guardado/em-andamento/ms-75` | Movimento sem quebrar Tarefas, com as 4 mudanças que ainda não estavam gravadas. Volta no MS-92 |

## Como abrir uma versão

Abra sempre em uma pasta nova, sem mexer na que está em uso:

```sh
git worktree add ../aberto-completo guardado/completo-2026-12
```

Para trazer um arquivo só: `git show MARCA:caminho/do/arquivo > destino`.

Para ver todas as marcas: `git tag -l 'guardado/*'`.

## Onde fica cada parte no aplicativo completo

- **Telas do site e do Mac:** `apps/web` e `apps/mac`.
- **Áreas:** `modules/`, uma pasta para cada uma: agenda, tarefas, notas, hábitos, estudos, biblioteca, finanças, projetos, reuniões, arquivos, painel, captura, busca, avisos e Cofre.
- **Contas, conexões e assistente:** `modules/conta`, `modules/conexoes`, `modules/clickup` e `modules/assistente`.
- **Sincronização e servidor:** `packages/sync`, `packages/servidor` e `packages/conectores`.
- **Visual:** `packages/ui`.
- **Formatos dos dados:** `contracts`.
- **Publicação, banco e cópias de segurança:** `infra`.

## O depósito

- **`arquivo/pastas/`, 28:** pastas de trabalho como estavam, com o que ainda não tinha sido gravado.
- **`arquivo/rascunhos/01` a `15`:** rascunhos soltos, do mais novo para o mais antigo.
- **`arquivo/ramos/`, 179:** linhas de trabalho que não entraram na versão principal.
- **`arquivo/pontas-soltas`, 1:** 802 gravações antigas sem nome, quase todas provas e testes. A marca abre vazia. Para ver a lista: `git log --no-walk guardado/arquivo/pontas-soltas^@`.

### Pastas

`ms-01-base-visual`, `ms-02-encaixe`, `ms-02-nome-e-marca`, `ms-03-preferencia-do-menu`, `ms-04-correcoes`, `ms-04-menu`, `ms-05-imagem-do-topo`, `ms-05-privacidade-final`, `ms-06-pasta-de-projetos`, `ms-06-pasta-final`, `ms-07-base-j`, `ms-07-correcoes`, `ms-07-espera`, `ms-07-medidas`, `ms-07-painel`, `ms-08-personagem-e-postais`, `ms-09-correcoes`, `ms-09-habitos`, `ms-09-medidas`, `ms-10-correcoes`, `ms-10-tarefas`, `ms-22-endereco-das-telas`, `ms-23-desenho-novo`, `ms-24-pagina-de-divulgacao`, `p1-copia-de-seguranca`, `p1-ligacao`, `p1-privacidade`, `p7-preparo-do-google`.

### Rascunhos

- `01`: visual dos estudos.
- `02`: listas gerais.
- `03`: comentar e criar no ClickUp.
- `04`: capa e foto no Mac.
- `05`: imagens no Mac.
- `06`: menu nativo.
- `07`: molduras das telas.
- `08`: sessão do Cofre.
- `09`: entrada do Cofre.
- `10`: contrato do Mac.
- `11`: armazenamento.
- `12`: Drive no Mac.
- `13`: tarefas sem internet.
- `14`: textos das tarefas sem internet.
- `15`: lista de tarefas.

### Ramos

- **Telas e funções (ms, mc, lg, p, pr), 66:** `lg-01-baixar-meus-dados`, `lg-02-a-provas`, `mc02-01-aceite-sem-perder`, `mc02-02-entrar-no-mac`, `mc03-04-sonda-aceite`, `mc06-02-posicao-na-copia`, `mc06-02-posicao-na-ponte-da-copia`, `mc11-03-barra-sem-internet`, `mc14-01-com-ebadb40`, `mc20-gravar`, `mc22-02-copia-do-google`, `mc29-04-junto-133`, `ms-01-base-visual`, `ms-02-encaixe`, `ms-02-nome-e-marca`, `ms-03-preferencia-do-menu`, `ms-04-correcoes`, `ms-04-menu`, `ms-05-imagem-do-topo`, `ms-05-privacidade-final`, `ms-06-pasta-final`, `ms-07-base-j`, `ms-07-correcoes`, `ms-07-espera`, `ms-07-medidas`, `ms-07-painel`, `ms-08-personagem-e-postais`, `ms-09-correcoes`, `ms-09-habitos`, `ms-09-medidas`, `ms-10-correcoes`, `ms-10-tarefas`, `ms-11-agenda`, `ms-12-financas`, `ms-13-biblioteca`, `ms-14-estudos`, `ms-15-notas`, `ms-16-drive-gmail-clickup`, `ms-17-reuniao-timbro`, `ms-18-cofre`, `ms-19-ajustes-conexoes`, `ms-20-entrada`, `ms-22-endereco-das-telas`, `ms-23-desenho-novo`, `ms-24-pagina-de-divulgacao`, `ms-25-captura-avisos-busca`, `ms-27-tarefa-sem-internet`, `ms-32-compat-lote-1`, `ms-32-compat-no-ar`, `ms-34-visual-provas`, `ms-37-varredura-2-provas`, `ms-37-varredura-provas`, `ms-37-varredura-provas-inicio`, `ms-37-varredura-provas-medida`, `ms-43-agenda-mes-na-tela-provas`, `ms-53-copia-trancada`, `ms-53-ensaio-provas`, `ms-53-passagem-provas`, `ms-54-nove-de-dez-provas`, `ms-60-acertos-pequenos`, `ms-64-sobre-o-lote-5`, `p1-copia-de-seguranca`, `p1-ligacao`, `p1-privacidade`, `p7-preparo-do-google`, `pr-03-neon-no-uso-real`.
- **Publicações preparadas (lote), 6:** `lote-4-compat-no-ar`, `lote-5-passagem-provas`, `lote-5-previa`, `lote-6-previa`, `lote-8-compat-no-ar`, `lote-8-passagem`.
- **Junções de vários trabalhos (junta), 32:** `junta/acertos-3`, `junta/agenda-google`, `junta/captura`, `junta/casa-verde-3`, `junta/clickup`, `junta/cofre`, `junta/cofre-57`, `junta/cofre-58`, `junta/cor6`, `junta/cor7`, `junta/cor8`, `junta/email`, `junta/envio-email`, `junta/fuso`, `junta/instalacao`, `junta/lancamentos`, `junta/leva-2`, `junta/leva-213`, `junta/leva-56`, `junta/lg02-71`, `junta/lg02-72`, `junta/limites`, `junta/mc25-01`, `junta/mc25-01-d`, `junta/pareamento`, `junta/perfis`, `junta/quadro-61`, `junta/rascunho`, `junta/sair-pendente`, `junta/sessao`, `junta/sync-tipos`, `junta/telas-a`.
- **Testes de uma dúvida só (sonda), 25:** `sonda-webkit-primeiro-acesso`, `sonda/altura-287`, `sonda/disputa`, `sonda/email-volta`, `sonda/google-eventos`, `sonda/lg02-controle`, `sonda/lg02-controle2`, `sonda/mc0304-medida`, `sonda/mc1203-tb0301`, `sonda/mc18-02`, `sonda/mc18-02b`, `sonda/mc24-02`, `sonda/op11-85`, `sonda/pareamento`, `sonda/passo-299`, `sonda/pulo-286`, `sonda/saida-275`, `sonda/sessao-294`, `sonda/sessao-296`, `sonda/seudia-285`, `sonda/sonda-mc28-03`, `sonda/tb0301-133`, `sonda/tempo-353`, `sonda/teto`, `sonda/volta-299`.
- **Correções (cor, toque, selo, textos), 15:** `cor-mc15-01-na-168`, `cor-mc23-02-copia-e-retirada`, `cor-mc23-02-indice-retirada`, `cor-mc24-03`, `cor-mc24-03-leva195`, `cor-sync-aceite`, `espera/textos-aprovados-579`, `espera/textos-aprovados-580`, `selo-guia-final`, `selo-textos-aprovados-sobre-576`, `selo-textos-aprovados-sobre-577`, `selo-textos-aprovados-sobre-581`, `toque-painel-estavel`, `toque-perdido`, `toque-perdido-leva-486`.
- **Cópias antigas de rascunhos (guarda), 17:** `guarda/integracao-mac`, `guarda/mc11-reserva`, `guarda/stash-0`, `guarda/stash-1`, `guarda/stash-10`, `guarda/stash-11`, `guarda/stash-12`, `guarda/stash-13`, `guarda/stash-14`, `guarda/stash-2`, `guarda/stash-3`, `guarda/stash-4`, `guarda/stash-5`, `guarda/stash-6`, `guarda/stash-7`, `guarda/stash-8`, `guarda/stash-9`.
- **Outros, 18:** `capturas-teste`, `clickup-guardar-minha`, `consumo-mac-199`, `contraprova-casca`, `ensaio-senha`, `figma-tarefas`, `papel-da-exclusao`, `papel-da-exclusao-133`, `percurso-ultimos-leva-410`, `provas-no-github`, `quedas-foco-telas-farol`, `rasc-reunioes`, `safari-primeiro-acesso`, `senha-banco-teste`, `swift-26`, `telas-estaveis-leva-494`, `telas-que-se-mexem`, `visual-conexoes-2`.

## Cuidados

- Não rode limpeza do Git (`gc` ou `prune`) nem apague ramos até o fim do projeto.
- Não envie estas marcas enquanto o repositório for público.
