# `@app/painel`

Promete mostrar, numa tela só, os blocos que os módulos registram. Não lê dado nenhum e não conhece módulo: quem monta o aplicativo entrega a lista de blocos.

| Porta | Promete |
|---|---|
| `dominio.ts` | saudação e data no fuso, sem ler o relógio |
| `interface.tsx` | `Painel`, `Estrutura` e os formatos de registro de telas, blocos e seções de Ajustes |

Ainda não existe: perfis, posição dos blocos e uso sem internet.

Testar: o roteiro de navegador de `@app/web`.

Um bloco, seção de Ajustes ou tela que falha ao desenhar não derruba os demais; a nova tentativa de um bloco ou seção relê somente as consultas que ele usou. O registro pode informar o acompanhamento de sua leitura: o Painel mostra a espera longa e o horário de atualização sem conhecer o módulo.
