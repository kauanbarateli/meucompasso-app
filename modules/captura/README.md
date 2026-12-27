# `@app/captura`

Promete guardar um texto na hora em que ele aparece e deixar para depois a decisão do que ele vira.

| Porta | Promete |
|---|---|
| `dominio.ts` | a situação de uma captura e o título que sai do texto |
| `contrato.ts` | campos aceitos por comando e consulta, os limites e os códigos de recusa |
| `servidor.ts` | `criarCapturaNoServidor(destinos)`: `criarCaptura`, `editarCaptura`, `converterCaptura`, `desfazerConversao`, `excluirCaptura`, `restaurarCaptura`; `capturas`, `contagemDeCapturas`, `capturaDeOrigem`; exportar e excluir os dados |
| `interface.tsx` | `ProvedorDeCaptura` (janela, aviso com Desfazer, Alt+Shift+C), `BotaoCapturar`, `AtalhoDePendentes`, `TelaCapturas` e `origemDaTarefa`; quem monta entrega os destinos como `DestinoNaTela` |

Capacidades: `captura.ler` e `captura.escrever`. Converter pede também a do destino.

## Destinos

A captura não conhece nenhum. Quem monta entrega cada um duas vezes, com o mesmo nome: `DestinoDaCaptura` no serviço (`apps/web/servidor/destinos-da-captura.ts`) e `DestinoNaTela` na casca (`apps/web/telas/destinos-na-tela.ts`). Ver o [ADR 0058](../../docs/adr/0058-captura-e-destinos-registrados.md).

## Invariantes

- Uma captura tem um destino só. Converter de novo, do mesmo aparelho ou de outro, responde aplicado e não cria nada.
- A captura e o destino mudam na mesma transação.
- Desfazer só apaga o destino que continua como nasceu.
- Excluir o destino não apaga a captura. Excluir a captura não apaga o destino.
- O texto não entra em recibo, diário nem diagnóstico.
- Excluir tem volta por 30 dias; depois a limpeza apaga.

Testar: `pnpm vitest run modules/captura apps/web/tests/captura` (os testes com banco precisam do Docker).
