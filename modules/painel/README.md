# `@app/painel`

Promete mostrar, numa tela só, os blocos que os módulos registram. Não lê dado nenhum e não conhece módulo: quem monta o aplicativo entrega a lista de blocos.

| Porta | Promete |
|---|---|
| `dominio.ts` | saudação e data no fuso, sem ler o relógio |
| `interface.tsx` | `Painel`, `Estrutura` e os formatos de registro de telas, blocos e seções de Ajustes |

Ainda não existe: perfis, posição dos blocos e uso sem internet.

Testar: o roteiro de navegador de `@app/web`.

Um bloco, seção de Ajustes ou tela que falha ao desenhar não derruba os demais; a nova tentativa de um bloco ou seção relê somente as consultas que ele usou. O registro informa obrigatoriamente o acompanhamento de sua leitura: o Painel mostra a espera longa e o horário de atualização sem conhecer o módulo.

Cada registro informa `acompanhamento: { consulta, useLeitura }` e `lugar: { coluna: "larga" | "estreita", ordem }`, com ordem inteira positiva. A montagem recusa dados ausentes ou inválidos e dois blocos no mesmo lugar. As colunas usam até 652 e 486 px; abaixo de 1000 px, os blocos seguem a ordem inicial em uma coluna. O lugar é apenas a disposição inicial, ainda sem personalização.
