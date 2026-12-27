# Atendimento

Não há plantão de 24 horas. O pedido chega pelo contato publicado em `/contato`. No aplicativo, **Ajustes, Ajuda e suporte** prepara a mensagem, que a pessoa lê, copia e envia: nada sai sozinho.

## Um relato de erro

1. Peça o código do pedido que aparece na mensagem. **Não peça captura de tela, senha, código de acesso nem conteúdo.**
2. Procure o código pelo campo `request_id`. Com o diagnóstico ligado (`DIAGNOSTICO_ATIVO=1`), fica 30 dias em `operation_diagnostics.events`; sem ele, só no registro do serviço. `pnpm diagnostico:resumo <código>` consulta o banco local.
3. Se várias pessoas relatam a mesma parte, veja [incidentes](incidentes.md).
4. Responda dizendo o que aconteceu e o que fazer, sem prometer o que não se sabe.

## Acesso perdido

| Situação | O que fazer |
|---|---|
| Esqueceu a senha e ainda recebe o e-mail | **Esqueci a senha**, na tela de entrada |
| Perdeu o e-mail e tem a conta aberta num aparelho | trocar o endereço por ele. **A troca ainda não existe** (MC03-03): até lá, não há como |
| Perdeu o e-mail e não tem aparelho aberto | não há como provar que a conta é da pessoa. **O endereço não é trocado**, nem por pedido ao contato |

Nunca troque e-mail ou senha direto no banco a pedido de alguém.

## Pedidos sobre os dados

Só atenda pedido que vem do e-mail da conta.

| Pedido | O que fazer |
|---|---|
| Saber o que guardamos | a [política de privacidade](../../apps/web/legal) lista por área; a cópia mostra os registros |
| Receber uma cópia | a própria pessoa pede em Ajustes, **Baixar meus dados** |
| Corrigir nome ou e-mail | **não há tela nem comando de operação ainda**. Anote o pedido e avise o responsável |
| Excluir a conta | **não há botão nem comando de operação ainda**. Anote o pedido, com a data, e avise o responsável |

Anote cada pedido, a data e a resposta, fora do repositório.
