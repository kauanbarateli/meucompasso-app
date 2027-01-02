# A chave do ClickUp dentro do aplicativo, e as tarefas sem segunda etapa

**Aceito.** Muda um ponto do [ADR 0140](0140-clickup-pela-chave-da-pessoa.md) e um do [ADR 0141](0141-entrar-dentro-do-aplicativo.md): no app de Mac, a chave deixa de ser colada só no navegador.

## Problema

Quem usa o app precisava sair dele para colar a chave e, de volta, não via tarefa nenhuma: nada é buscado até escolher espaços e listas.

## Decisão

No Mac, a pessoa cola a chave na própria janela: um campo e um botão. A chave vai da página ao Swift pelo canal privado da ponte (`conectarPorChave`) e do Swift à mesma rota da web (`POST /api/conexoes/{servico}/chave`), com o acesso do aparelho. A página recebe de volta só qual conexão nasceu.

O botão diz "Conectar e trazer minhas tarefas". **Esse clique é a escolha de todos os espaços e listas que a chave alcança**, e as tarefas atribuídas à pessoa chegam sem outra etapa. Assim o texto de privacidade continua verdadeiro sem mudar: o que se busca é o que a pessoa escolheu. Escolher espaços e listas passa a ser um filtro opcional; quem já tem filtro fica com ele.

A conta ligada antes desta mudança, sem escolha nenhuma, ganha o botão "Trazer minhas tarefas", que faz a mesma escolha.

## Ameaça, motivo e limite

- **Chave no caminho.** Só a origem fechada, na janela principal, fala com a ponte. A chave existe em memória até o pedido sair: não entra em fila, banco local, registro, diagnóstico, erro nem endereço, e o tipo que a carrega não se deixa imprimir. **Limite:** como na senha, quem cola na janela do app confia no app.
- **Sem internet** o pedido é recusado na hora. Nada é guardado para tentar depois.
- **Quem pode usar a rota.** O navegador, pelo cookie, como antes; e o aplicativo do próprio aparelho. Agente e acesso delegado não. O aplicativo não tem cookie dividido entre abas, então pode omitir `x-app-account`; se mandar, tem de ser a conta dele. Origem, aceite, cofre e o limite de 10 tentativas por conta em 10 minutos são os do ADR 0140.
- **Trazer sem escolha na tela.** O pedido `trazer` acompanha a busca de espaços: só quando ela termina é que tudo fica escolhido e as cargas entram na fila, com as páginas e o limite do ClickUp do ADR 0140. Atualizar não repete tarefa.

## Prova e limite

`apps/web/tests/clickup-trazer.banco.test.ts`, `apps/web/tests/clickup-trazer-aplicativo.banco.test.ts`, os testes da ponte e o roteiro do Mac, todos com chaves e respostas sintéticas. Nada foi provado contra o ClickUp de verdade. O espaço ou a lista criados depois da escolha não entram sozinhos: ficam no filtro, sem marcar.
