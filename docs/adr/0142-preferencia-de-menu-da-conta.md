# Preferência de menu da conta

28/12/2026. Escrito com o ticket MS-03; as provas ainda não rodaram.

## Decisão

- **Linha própria** (`menu_preferences`), uma por conta, com versão própria. A aparência tem uma versão só: com o menu nela, trocar o tema num aparelho recusaria a escolha de menu feita em outro. Sem linha, vale o padrão, na versão 1.
- **Listas fechadas.** Campos de rede e de banco em inglês, valores em português. Os códigos ficam gravados: acrescentar, renomear ou tirar um pede migração e a mudança nas três cópias da lista (`modules/conta/dominio.ts`, o `CHECK` da tabela e `RecebimentoDaCopia.swift`). Os nomes das áreas na tela ficam com quem desenha.

| Campo | O que é | Valores |
|---|---|---|
| `format` | o formato | `indice`, `capsula`, `veleiro`, `borda` |
| `menu_shortcuts` | os atalhos do menu | até 5 destinos, em ordem, sem repetir; pode ficar vazio |
| `collapsed_groups` | os grupos recolhidos | `meu_dia`, `trabalho`, `pessoal` |
| `summaries` | os resumos no menu | ligado ou desligado |

- **Destinos:** `painel`, `tarefas`, `agenda`, `habitos`, `projetos`, `notas`, `drive`, `reunioes`, `biblioteca`, `estudos`, `financas`, `cofre`, `capturas`, `ajustes`.
- **Grupos:** `meu_dia` (painel, tarefas, agenda, habitos), `trabalho` (projetos, notas, drive, reunioes) e `pessoal` (biblioteca, estudos, financas, cofre). `capturas` e `ajustes` ficam fora dos grupos.
- **Padrão:** Cápsula; atalhos painel, tarefas, agenda, projetos e habitos; nenhum grupo recolhido; resumos ligados.
- **Caminho comum.** A consulta `preferenciaDoMenu` e o comando `mudarPreferenciaDoMenu` (registro `preferencia_do_menu`, com o identificador da conta) são só do aplicativo, com `conta.ler` e `conta.escrever`. O conflito é por campo: aparelhos que mudam campos diferentes gravam os dois.
- **Área oculta ou desativada** ([ADR 0095](0095-ocultar-atalho-e-desativar-modulo.md)) não muda a escolha. Quem desenha passa os destinos por `destinosVisiveis`, que pula a área e mantém a ordem.
- **Primeira pintura na web, sem cookie novo.** A página já tem a sessão, então o servidor lê o menu e o entrega no primeiro desenho. No Painel a leitura vem junto de `minhaConta`, sem outra ida ao banco; na tela do Cofre é uma ida a mais. O cookie continua levando só a aparência ([ADR 0052](0052-aparencia-da-conta.md)).
- **Mac.** A cópia leva a escolha, e a conta que nunca escolheu usa o padrão. Sem internet a mudança aparece na hora, fica na fila e sai depois. Recusada porque outro aparelho andou antes, vale a da conta, sem pergunta em Envio deste Mac.
- **Primeira pintura no Mac.** O app guarda, cifrado na cópia da conta, o último menu que a tela mostrou (`menuGuardar` e `menuLer`) e desenha com ele antes da primeira resposta. A leitura do menu no serviço vai fora do lote da abertura ([ADR 0134](0134-consultas-em-lote.md)): no lote, ela empurrava Tarefas de hoje para o segundo pedido, junto de Seu dia. Custa um pedido a mais na abertura.

## Privacidade versão 2

`apps/web/legal/privacidade-2.ts` é rascunho, sem pedir novo aceite, e uma só para o MS-03, o MS-05 e o MS-08. Enquanto for rascunho, a compilação de produção para (`verificar-producao.mjs`) e o cadastro fora do computador fica fechado. O serviço continua exigindo a versão 1: quem já aceitou não aceita de novo. Só sai do rascunho com o sim do responsável.

Já está nela, do MS-03:

- na lista completa: “O formato do menu, os atalhos do menu na ordem, os grupos recolhidos e se os resumos aparecem.” Para “Mostrar o menu como você escolheu em cada aparelho.”, “Enquanto a conta existir.”;
- em “No aplicativo para Mac”: “Essa cópia guarda também a sua escolha do menu e uma miniatura da imagem que você colocar no topo do Painel.” A miniatura já era guardada, e a versão 1 não dizia.

Falta juntar, cada um com o seu dado. A lista completa tem de ser igual ao inventário (`textos.test.ts`), por isso o texto não entra antes.

**MS-05, imagem do topo.** A versão 1 já fala das referências à foto e à imagem do Painel e do foco; o novo é a escolha:

- em `public.account_profiles`, no `inventario.ts` da conta e na entrada igual da lista completa, `guarda` passa a: “O nome de exibição, o nome que você prefere na saudação, as referências à foto e à imagem do Painel, qual imagem você escolheu para o topo do Painel, o foco da imagem e os atalhos pessoais.”;
- em “No aplicativo para Mac”, a frase passa a: “Essa cópia guarda também a sua escolha do menu e qual imagem você escolheu para o topo do Painel (com uma miniatura dela quando a imagem é sua).”

**MS-08, personagem de Hábitos:**

- no inventário e na lista completa: “O corte e a cor do cabelo, os óculos, o tom de pele e a camiseta do personagem de Hábitos, e se o personagem e os postais aparecem.” Para “Desenhar o personagem como você escolheu, e só para isso.”, “Enquanto a conta existir.”;
- em “No aplicativo para Mac”, com o MS-05 junto, a frase fica: “Essa cópia guarda também a sua escolha do menu, qual imagem você escolheu para o topo do Painel (com uma miniatura dela quando a imagem é sua) e as escolhas do personagem de Hábitos.”

**Na aprovação:** tirar o `rascunho` e pôr a data, registrar o resumo da versão 2 em `PUBLICADAS` (`textos.test.ts`) e trocar o que `cadastro.test.ts` e `paginas-legais.test.tsx` esperam do rascunho.

## Ameaça, motivo e limite

- **Menu de outra pessoa.** Não há cookie nem guarda no navegador. No Mac o menu fica dentro da cópia cifrada da conta, sem nome nem identificador, só o que o desenha.
- **Código inventado.** O contrato recusa antes de gravar, o banco confere as listas e o Mac não guarda código que não conhece. A repetição quem recusa é o contrato; o banco não a confere.
- **Outro cliente.** A consulta e o comando são só do aplicativo, como os da aparência.

## O que se perde

- A mudança feita em outro aparelho só aparece no Mac depois da primeira leitura: até lá vale a guardada.
- Sem internet, o Mac não sabe quais áreas estão ocultas, só as desativadas na busca, e o menu pode mostrar um atalho de área oculta, como o menu atual.
- Um app do Mac mais antigo não conhece a preferência e segue com o menu dele.
