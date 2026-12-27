# `@app/cliente`

As portas por onde uma tela fala com quem a monta: dados e navegação, e o que o envio deixou para a pessoa decidir. A mesma tela roda no navegador e no pacote do Mac ([ADR 0013](../../docs/adr/0013-duas-cascas-uma-interface.md)).

| Porta | Promete |
|---|---|
| `dados.ts` | `PortaDeDados` (a conta da tela, comandos e consultas), o envelope do comando (`criarOperacao`), o recibo e `FalhaDeDados` |
| `envio.ts` | o conflito por campo e o rascunho que esperam a pessoa, como a casca os entrega à tela |
| `http.ts` | o adaptador do navegador: `/api/v1` na mesma origem |
| `interface.tsx` | `ProvedorDoCliente`, `useCliente`, `useConsulta` e `PortaDeNavegacao` |
| `rascunho.ts` | depósito cifrado, ainda sem ligação com telas e serviço |
| `mac.ts` | o adaptador do app de Mac, pela ponte de [`ponte-mac/v1`](../../contracts/ponte-mac/v1/README.md): os dados e a entrada |
| `interface.tsx` | `ProvedorDoCliente`, `useCliente`, `useConsulta`, `useMemoriaDaConta` e `PortaDeNavegacao` |
| `mac.ts` | o adaptador do app de Mac, pela ponte de [`ponte-mac/v1`](../../contracts/ponte-mac/v1/README.md) |

## Invariantes

- **Memória da conta**: `useMemoriaDaConta` guarda o que precisa sobreviver à troca de tela, só em memória e nunca no navegador. É de uma conta: outra começa do zero. Enquanto houver pendência, sair ou recarregar avisa em qualquer tela.
- **Cada pedido diz a conta da tela.** O adaptador do navegador nasce com a conta e a manda em `x-app-account`. Se outra entrou no mesmo navegador, o serviço responde `sem_sessao` sem gravar nem mostrar nada dela.
- **No Mac, a conta vem do app.** `abrirDadosDoMac` a pergunta antes de a tela ser montada, e o app prende a tela a ela. Sem resposta, como na abertura sem rede, `conta` é um valor que não é de ninguém e o envio não sai: guardado com esse valor, ele seria esquecido ao recarregar.
- **O relógio das telas é o do serviço.** O adaptador do navegador entrega a hora de cada resposta (cabeçalho `Date`, com precisão de um segundo), e a casca corrige o relógio que passa às telas.
- **A tela relê quando a página volta a ter o foco.** A casca informa recarga ou retorno de página preservada; sem essa informação, a tela relê por segurança.
- **Mudança que alcança tudo**, como a do fuso: `useRelerTudo` refaz cada leitura guardada.
- **O dia vira sozinho**, com a página aberta. O provedor mantém um temporizador para todas as telas; `useDiaDeHoje(fuso)` compartilha esse dia, que compara datas pelo relógio corrigido e nunca marca mais que um minuto adiante, porque o temporizador não conta o repouso do computador. Na virada ele redesenha e relê; antes dela não consulta nada.
- A consulta pode receber um validador de contrato; ele também confere dados da primeira pintura antes de entregá-los à tela.
- **Bloco lento.** `useConsulta` avisa após 3 segundos sem cancelar o pedido; uma resposta tardia continua válida. O horário de atualização vem da própria leitura.
- **Espera de 15 segundos.** Sem resposta nesse tempo, o adaptador desiste e devolve `sem_resposta`. O envio pode ter chegado: reenviar a mesma operação é seguro.
- **Salvar manda o que a tela mostrava.** Cada campo vai com o valor visto e o novo, junto da versão vista.
- **Uma operação nasce uma vez.** Sem recibo, reenvia-se a mesma, com o mesmo `operation_id`.
- `FalhaDeDados` é a falta de resposta que valha. Recibo, mesmo de recusa, não é falha.
- Perder a sessão cobre a tela inteira e preserva o texto. A tela volta quando a mesma conta recupera a sessão. Nenhum módulo leva a pessoa à entrada por conta própria: quem decide é a casca. A do Mac cobre quando o registro de janelas diz que há texto por salvar, e abre a entrada quando não há.
- A casca do Mac pode preservar o código `sem_internet` em uma consulta específica; nas demais operações, a convenção de falta de resposta permanece.
- No Mac, o que o JSON trocaria de valor, como `NaN` ou data, não é enviado. A casca é avisada de cada resposta, para dizer quando falta internet.
- As consultas em memória morrem com a página: trocar de conta recarrega.

Há um terceiro adaptador só de teste, em memória, em `apps/web/roteiro/memoria`. Testar: `pnpm vitest run packages/cliente` e o roteiro de navegador de `@app/web`.

Uma janela pode usar `useHistoricoDaJanela({ segurar, aoFechar })`: ela ocupa uma entrada, Voltar a encerra e o callback limpa o estado inclusive ao sair da tela. `segurar()` bloqueia a volta durante um envio; a casca pode passar `segurarJanelas` ao provedor para pausá-la por fora. O mesmo registro informa apenas se há rascunho, sem receber o texto, para adiar o desvio ao aceite enquanto a pessoa escreve. O retorno do gancho pede o fechamento pelo histórico. Ao recarregar, a entrada da janela anterior é retirada.

Com o `Dialogo`, use `useHistoricoDoDialogo({ dialogoRef, segurar, aoFechar })` para obter `fechar` e `finalizar`. Ligue `finalizar` ao `onClose` para limpar o estado depois da devolução do foco. Se a tela sair antes do evento, o gancho finaliza na desmontagem real. Cada janela executa `aoFechar` uma vez. `aoImpedirVolta` é opcional e pode pedir confirmação quando a própria janela segura Voltar ou Escape. Enquanto a casca segurar a janela, a confirmação não aparece.

## Depósito de rascunhos em construção

A porta recebe armazenamento, relógio, Web Crypto, uma trava entre abas e chave de sessão não exportável. A autorização nasce desligada. Só aceita os campos explícitos de primeira tarefa, nova tarefa e detalhe; senha, Cofre, confirmações e propriedades adicionais são recusados. O armazenamento recebe um envelope cifrado, a escolha de autorização e uma geração aleatória por navegador, sob chaves fixas que não identificam a conta. A escolha só é confirmada se a geração reservada antes de pedir a chave continuar atual. A trava serializa gravação e limpeza; a geração invalida instâncias criadas antes de sair ou trocar de conta. Uma saída tardia limpa apenas a geração que viu antes do pedido, sem apagar o que a próxima sessão já assumiu. A versão do registro e o prazo de 30 dias ficam cifrados com o texto.

**Ameaça:** outra conta no mesmo navegador, ou a leitura do armazenamento sem a chave da sessão, descobrir um rascunho. **Motivo:** AES-GCM com nonce novo e chave entregue por sessão; a leitura com outra chave devolve vazio e não altera o envelope. **Limites:** a casca web usa Web Locks para limpar na entrada e na saída confirmada, e obtém a chave só em memória. Se o serviço não responder ou o aceite estiver pendente, a limpeza espera uma leitura posterior; se Web Locks ou Web Crypto não estiverem disponíveis, ela não ocorre. A autorização e as telas de edição ainda não usam o depósito. Uma revisão cifrada impede que uma aba sobrescreva uma edição mais nova ou recrie um rascunho removido; a interface ainda precisa avisar e preservar o texto quando a gravação for recusada. Os vencidos são eliminados na próxima leitura ou gravação; com o navegador fechado não há limpeza ativa. Não usar em produção antes dessas ligações e da prova A/B.
