# Comandos pelo teclado

**Proposta.** A janela da busca também executa comandos; cada módulo declara os seus, e a pessoa troca as combinações.

## Quem declara e quem executa

- O módulo exporta, na porta de interface, a lista dos seus comandos: nome, ícone, combinação de fábrica e a tela onde o botão mora.
- Executar é apertar o botão que já existe, marcado com `data-comando`: o mesmo bloqueio, a mesma confirmação e o mesmo caminho do clique. Sem o botão à vista, o app vai à tela dele e aperta quando ele puder. Onde não há botão, um componente atende pelo nome (a captura). Nenhum comando fala com o serviço por fora da tela.
- **Relação nova:** nenhuma entre módulos. O tipo do comando e o registro vivem em `packages/cliente`; a janela, o atalho e a tela de troca são do módulo `busca`; quem monta o app junta as declarações e tira as de área desativada e as de tela que a casca não tem. "Ir para" sai das telas registradas.
- O Cofre não declara comando.

## As combinações

- Só com Control, Option ou Command: sem eles a tecla é digitação, ou é das setas e do Shift de quem seleciona itens.
- Nada dispara num campo, com uma janela aberta ou em tecla que alguém já tratou. A busca continua abrindo com ⌘K ou Ctrl+K, como na MC23-01.
- A lista de reservadas do macOS e dos navegadores fica no código, com o motivo de cada uma; a tela recusa dizendo o porquê, e o serviço recusa de novo. Uma combinação não serve a dois comandos.
- As trocas são uma linha por conta (`shortcut_choices`), com política por linha. Sem linha, valem as de fábrica; restaurar grava nenhuma troca. Entram no inventário, na cópia dos dados e no texto de privacidade.

## No Mac

A tela entrega ao app os comandos que oferece, com as combinações que valem (`comandos`, na ponte), e o app monta o menu **Comandos**. Escolher um item avisa a página, que executa; escolhido pelo teclado num campo, ou com uma janela aberta, nada acontece.

## Limites

- Sem internet, o Mac usa as combinações de fábrica.
- Não há contagem de comandos usados: nada é medido.
- A lista de reservadas não foi conferida navegador por navegador.
- No app de Mac não foi medido como o menu se comporta com Option e Shift dentro de um campo.
