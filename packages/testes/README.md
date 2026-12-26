# `@app/testes`

O que as suítes dividem.

| Porta | Promete |
|---|---|
| `ambiente.ts` | uma base própria por arquivo de teste, a API no processo, relógio controlado e pessoas sintéticas com sessão de verdade |
| `banco-local.ts` | `exigirBancoLocal`: recusa todo endereço que não seja desta máquina; `prepararBancoDoRoteiro`: só prepara a base local descartável do roteiro |
| `portas.ts` | as portas dos servidores de roteiro desta cópia, a origem da sessão e o aviso de porta ocupada |

Invariante: quem conecta usa as partes devolvidas por `exigirBancoLocal`, não o texto do endereço.

`BancoDasSuites` tem dois campos opcionais, `hostDoServico` e `bancoDeManutencao`, usados só pelo comando de `infra/neon`. Sem eles, as suítes são as do contêiner.

Testar: `pnpm vitest run packages/testes`.
