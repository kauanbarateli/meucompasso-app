# `@app/cliente`

As duas portas por onde uma tela fala com quem a monta: dados e navegação. A mesma tela roda no navegador e no pacote do Mac ([ADR 0013](../../docs/adr/0013-duas-cascas-uma-interface.md)).

| Porta | Promete |
|---|---|
| `dados.ts` | `PortaDeDados` (a conta da tela, comandos e consultas), o envelope do comando (`criarOperacao`), o recibo e `FalhaDeDados` |
| `http.ts` | o adaptador do navegador: `/api/v1` na mesma origem |
| `interface.tsx` | `ProvedorDoCliente`, `useCliente`, `useConsulta` e `PortaDeNavegacao` |

## Invariantes

- **Cada pedido diz a conta da tela.** O adaptador do navegador nasce com a conta e a manda em `x-app-account`. Se outra entrou no mesmo navegador, o serviço responde `sem_sessao` sem gravar nem mostrar nada dela.
- **O relógio das telas é o do serviço.** O adaptador do navegador entrega a hora de cada resposta (cabeçalho `Date`, com precisão de um segundo), e a casca corrige o relógio que passa às telas.
- **A tela relê quando a página volta a ter o foco.** A casca informa recarga ou retorno de página preservada; sem essa informação, a tela relê por segurança.
- **O dia vira sozinho**, com a página aberta. O provedor mantém um temporizador para todas as telas; `useDiaDeHoje(fuso)` compartilha esse dia, que compara datas pelo relógio corrigido e nunca marca mais que um minuto adiante, porque o temporizador não conta o repouso do computador. Na virada ele redesenha e relê; antes dela não consulta nada.
- A consulta pode receber um validador de contrato; ele também confere dados da primeira pintura antes de entregá-los à tela.
- **Bloco lento.** `useConsulta` avisa após 3 segundos sem cancelar o pedido; uma resposta tardia continua válida. O horário de atualização vem da própria leitura.
- **Espera de 15 segundos.** Sem resposta nesse tempo, o adaptador desiste e devolve `sem_resposta`. O envio pode ter chegado: reenviar a mesma operação é seguro.
- **Salvar manda o que a tela mostrava.** Cada campo vai com o valor visto e o novo, junto da versão vista.
- **Uma operação nasce uma vez.** Sem recibo, reenvia-se a mesma, com o mesmo `operation_id`.
- `FalhaDeDados` é a falta de resposta que valha. Recibo, mesmo de recusa, não é falha.
- Sessão vencida ou de outra conta não tira a pessoa da tela, nem na consulta nem no envio. Quem decide é a casca, na porta de dados que ela entrega: a do navegador cobre a tela inteira, texto inclusive, e a devolve quando a mesma conta volta a ter sessão. Casca nova precisa fazer o mesmo.
- As consultas em memória morrem com a página: trocar de conta recarrega.

O segundo adaptador existe só em teste, em memória, em `apps/web/roteiro/memoria`. Testar: o roteiro de navegador de `@app/web`.
