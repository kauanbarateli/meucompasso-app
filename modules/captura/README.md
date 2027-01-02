# `@app/captura`

Promete guardar um texto na hora em que ele aparece e deixar para depois a decisão do que ele vira.

| Porta | Promete |
|---|---|
| `dominio.ts` | a situação de uma captura e o título que sai do texto |
| `contrato.ts` | campos aceitos por comando e consulta, os limites e os códigos de recusa |
| `servidor.ts` | `criarCapturaNoServidor(destinos)`: `criarCaptura`, `editarCaptura`, `converterCaptura`, `desfazerConversao`, `excluirCaptura`, `restaurarCaptura`; `capturas`, `contagemDeCapturas`, `capturaDeOrigem`; exportar e excluir os dados |
| `local.ts` | a área do app local do Mac, `montarAreaDeCaptura(destinos)`, e o que o app do serviço usa sem rede: o catálogo da fila e as consultas `capturas` e `contagemDeCapturas` |
| `interface.tsx` | `ProvedorDeCaptura` (janela, aviso com Desfazer, Alt+Shift+C), `BotaoCapturar`, `AtalhoDePendentes`, `TelaCapturas` e `origemDaTarefa`; quem monta entrega os destinos como `DestinoNaTela` |

Capacidades: `captura.ler` e `captura.escrever`. Converter pede também a do destino.

## Destinos

A captura não conhece nenhum. Quem monta entrega cada um duas vezes, com o mesmo nome: `DestinoDaCaptura` no serviço (`apps/web/servidor/destinos-da-captura.ts`) e `DestinoNaTela` na casca (`apps/web/telas/destinos-na-tela.ts`). Ver o [ADR 0058](../../docs/adr/0058-captura-e-destinos-registrados.md).

## Rascunho retomado

Retomar um rascunho nunca grava por cima de algo que mudou depois dele. A captura que já entrou no serviço e foi editada em outro lugar fica como está, e o texto do rascunho vira outra captura; a excluída, também. O "Desfazer" nunca exclui uma captura que existia antes da janela.

## No app local do Mac

Não há serviço, fila nem prazo: o banco do aparelho é o único lugar das capturas. A área atende os comandos do serviço e mais `esvaziarCapturasExcluidas`, e as consultas `capturas`, `contagemDeCapturas`, `capturaDeOrigem` e `capturasExcluidas`. Excluída, a captura fica até a pessoa esvaziar.

Os destinos são os das áreas que o app local tem (`apps/mac/local/pagina/destinos-da-captura.ts`), e a captura muda na mesma gravação do destino. A nota é a exceção, porque é um arquivo: o arquivo nasce primeiro e a captura só é marcada como convertida depois dele.

Com o app aberto, ⌃⌥C chama a janela flutuante mesmo em segundo plano. Enter guarda, ⇧ Enter quebra a linha e Esc fecha sem perder o rascunho enquanto o app continua aberto. Ajustes permite trocar ou desligar o [atalho global](../../contracts/ponte-mac/v1/README.md#atalho-global-da-captura-local). A janela usa o mesmo comando `criarCaptura` do formulário local.

## Sem rede, no app do Mac

`apps/mac/pacote/captura-do-motor.ts` grava o comando no armazém antes de ir à rede e só depois o envia, com a mesma operação. Criar, editar, converter, desfazer e excluir esperam na fila, em ordem. A cópia que desce do serviço não traz capturas: sem rede aparecem só as feitas ou mexidas naquele Mac, e a tela diz isso. O que o serviço recusou não se perde: o texto em conflito é escolhido em "Envio deste Mac", e o resto fica ali até a pessoa copiar ou descartar. A lista vem em páginas que cabem na ponte do Mac.

## Invariantes

- Uma captura tem um destino só. Converter de novo, do mesmo aparelho ou de outro, responde aplicado e não cria nada. O recibo vem sem número de mudança, e quem pediu é avisado do que não foi gravado: na tela, ou em "Envio deste Mac" quando o envio saiu da fila.
- A captura e o destino mudam na mesma transação.
- Desfazer só apaga o destino que continua como nasceu.
- Excluir o destino não apaga a captura. Excluir a captura não apaga o destino.
- O texto não entra em recibo, diário nem diagnóstico.
- Excluir tem volta por 30 dias no serviço; depois a limpeza apaga. No app local não há prazo.

Testar: `pnpm vitest run modules/captura apps/web/tests/captura` (os testes com banco precisam do Docker).

A criação e a edição de texto usam a peça comum de rascunho protegido na casca web. Se a captura mudou, a pessoa escolhe entre os textos. A tela de conversão e suas confirmações não leem nem alteram rascunhos.
