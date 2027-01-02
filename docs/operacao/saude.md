# Saúde falhando

| Pedido | Responde | Acorda o banco |
|---|---|---|
| `GET /api/saude` | versão no ar e serviço de pé | não |
| `GET /api/operacao/vivo` | página de disponibilidade | não |
| `GET /api/saude/banco`, com `Authorization: Bearer $SAUDE_SEGREDO` | se o banco responde | sim |

**Vigia automática usa somente rotas que não consultam o banco.** A visita real detecta falhas do banco; sem visitas, essa falha pode permanecer despercebida até uma verificação explícita. O banco gratuito tem franquia de horas acordado: perguntar por ele a cada poucos minutos o mantém ligado o mês inteiro. O segundo é para a publicação e para quem opera.

A resposta não traz mensagem de erro, endereço nem nome de tabela.

## `/api/saude` não responde

1. Se acabou de publicar, [volte](voltar.md).
2. Senão, veja no painel da hospedagem se o projeto está no ar e se a cota acabou.

## Responde `401` em `/api/saude/banco`

O segredo do pedido não é o do ambiente, ou `SAUDE_SEGREDO` não foi definido.

## Responde `503`

1. Espere um minuto e peça de novo, uma vez: o banco pode estar acordando.
2. No painel do banco, veja se a franquia do mês acabou. Os limites estão no relatório de PR-03, em `docs/provas`.
3. Confira se `BANCO_SERVICO_URL` é do papel `app_service`. Com o dono, o serviço se recusa a atender.
4. Se começou em uma publicação, [volte](voltar.md).
