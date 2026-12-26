# `@app/reunioes`

Recebe transcrições autorizadas. O [contrato v1](../../contracts/timbro/v1/README.md)
lista os campos aceitos e as recusas. O texto fica associado a uma sessão; falas
podem se sobrepor e uma lacuna pode ter duração zero.

- `dominio.ts` confere identidades e ordem na linha do tempo.
- `contrato.ts` confere a forma dos pedidos e expõe códigos estáveis.

Prova local: `pnpm vitest run modules/reunioes/tests/contrato.test.ts`.
