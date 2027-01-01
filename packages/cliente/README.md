# `@app/cliente`

As portas por onde uma tela fala com quem a monta: dados e navegação, e o que o envio deixou para a pessoa decidir. A mesma tela roda no navegador e no pacote do Mac ([ADR 0013](../../docs/adr/0013-duas-cascas-uma-interface.md)).

| Porta | Promete |
|---|---|
| `dados.ts` | `PortaDeDados` (a conta da tela, comandos e consultas), o envelope do comando (`criarOperacao`), o recibo e `FalhaDeDados` |
| `envio.ts` | o conflito por campo e o rascunho que esperam a pessoa, como a casca os entrega à tela |
| `local.ts` | `abrirDadosLocais`: a mesma `PortaDeDados` gravando no aparelho, sem fila, conta nem envio. Recebe o armazém e as áreas e não conhece nenhuma delas. `enviar` só responde depois de o armazém confirmar; falha do disco é `FalhaDeDados` com `falha_no_disco` |
| `http.ts` | o adaptador do navegador: `/api/v1` na mesma origem |
| `interface.tsx` | `ProvedorDoCliente`, `useCliente`, `useConsulta` e `PortaDeNavegacao` |
| `rascunho.ts` | depósito cifrado, ainda sem ligação com telas e serviço |
| `mac.ts` | o adaptador do app de Mac, pela ponte de [`ponte-mac/v1`](../../contracts/ponte-mac/v1/README.md): os dados e a entrada |
| `interface.tsx` | `ProvedorDoCliente`, `useCliente`, `useConsulta`, `useMemoriaDaConta` e `PortaDeNavegacao` |
| `mac.ts` | o adaptador do app de Mac, pela ponte de [`ponte-mac/v1`](../../contracts/ponte-mac/v1/README.md) |

## Invariantes

- **Memória da conta**: `useMemoriaDaConta` guarda o que precisa sobreviver à troca de tela, só em memória e nunca no navegador. É de uma conta: outra começa do zero. Enquanto houver pendência, sair ou recarregar avisa em qualquer tela.
- **Leitura com corpo:** `consultarComCorpo` envia entrada de leitura por POST sem endereço nem fila. A porta é opcional; a casca do Mac aceita apenas a prévia de extrato pela ponte específica.
- **Cada pedido diz a conta da tela.** O adaptador do navegador nasce com a conta e a manda em `x-app-account`. Se outra entrou no mesmo navegador, o serviço responde `sem_sessao` sem gravar nem mostrar nada dela.
- **No Mac, a conta vem do app.** `abrirDadosDoMac` a pergunta antes de a tela ser montada, e o app prende a tela a ela. Sem resposta, como na abertura sem rede, `conta` é um valor que não é de ninguém e o envio não sai: guardado com esse valor, ele seria esquecido ao recarregar.
- **O relógio das telas é o do serviço.** O adaptador do navegador entrega a hora de cada resposta (cabeçalho `Date`, com precisão de um segundo), e a casca corrige o relógio que passa às telas.
- **A tela relê quando a página volta a ter o foco.** A casca informa recarga ou retorno de página preservada; sem essa informação, a tela relê por segurança.
- **O endereço da tela muda pela casca.** Use `substituirEndereco` (na mesma entrada) ou `acrescentarEndereco` (entrada nova, que Voltar desfaz). Escrever em `history` com o estado de agora leva junto as marcas do roteador do site, que volta ao endereço anterior.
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

Tela que abre uma janela de cada vez guarda qual está aberta em `useJanelaAberta`, e não num `useState` próprio. A janela que fechou ainda avisa depois de sumir (o evento `close`, a resposta de um envio), e outra já pode ter sido pedida: `montar` faz cada pedido nascer uma janela nova e entrega a ela um `fechar` que só fecha a ela. Com o estado próprio e `setJanela(null)`, a janela nova se fechava sozinha ou o pedido se perdia.

## Rascunho protegido no navegador

A casca web fornece `ProvedorDeRascunhos` e implementa `PortaDeRascunhos`. `useRascunhoProtegido` recebe tela, registro, valores permitidos e a função que aplica a retomada; `AvisoDeRascunho` oferece Continuar e Descartar e só promete proteção após gravação confirmada. A tela chama `finalizar` depois de salvar ou de descartar; uma falha ou `false` não significa que o texto foi guardado. Para telas que não podem guardar conteúdo, passe `ativo: false`: elas não leem, escrevem nem removem rascunhos. Não passe senha, Cofre nem confirmações externas.

Tarefa e captura admitem até 10 mil caracteres de texto por rascunho; a Nota aceita até 200 mil, conforme a integração da leva 79. O envelope completo admite até 700 KB de dados antes da cifra. Se exceder o limite, a gravação recusa e a tela informa que o texto depende da aba. Registros de telas ainda desconhecidas são conservados ao ler ou alterar os conhecidos. A captura nova e o compromisso novo guardam também, dentro do conteúdo cifrado, o identificador do que vão criar (a captura, também o do destino), para que salvar depois de recarregar não crie outro registro. Quem retoma confere antes o que já existe: retomar um rascunho nunca grava por cima de algo que mudou depois dele. Eles ficam na entrada, fora do rascunho: a versão anterior os ignora ali. Na leitura, um campo de rascunho desconhecido é tolerado e não é apagado enquanto a entrada não for escrita de novo; na gravação, ele é recusado.

A autorização nasce desligada e a chave fica só em memória. O armazenamento contém um envelope cifrado, a escolha e uma geração aleatória, sem identificador de conta. Web Locks serializa gravações e limpeza; revisão cifrada evita sobrescrever alterações mais novas e a geração invalida respostas antigas. A saída confirmada limpa apenas a geração que observou. A chave por conta e navegador é renovada no serviço enquanto usada; a troca de senha regrava com a chave nova e avisa outras abas. São enviados apenas códigos fixos de criação, retomada e descarte ao diagnóstico, sem texto ou identificador de registro.

**Nota:** usa as telas `nova-nota` e `detalhe-nota`, com título e documento. O texto por salvar e o recusado ficam guardados até o serviço recebê-los; descartar, salvar, sair e trocar de conta os tiram. Documento acima de `LIMITE_DA_NOTA_NO_RASCUNHO` não é cortado: a tela avisa que ele depende da aba. Retomado sobre uma nota que mudou, o texto sai pela versão vista e vai à comparação. A nota não chama `finalizar`, que encerra o rascunho da tela: ela continua sendo editada depois de salvar.

**Ameaça:** outra conta no mesmo navegador, ou a leitura do armazenamento sem a chave, descobrir um rascunho. **Motivo:** cifra autenticada com chave entregue pela sessão, autorização por navegador e isolamento por conta; o conteúdo não entra no diagnóstico. **Limites:** sem Web Locks, Web Crypto, conexão para obter a chave ou aceite válido, não se promete proteção. A limpeza de restos espera uma leitura bem-sucedida; com o navegador fechado não há limpeza ativa. Texto em memória depende da aba. As provas de tela deste passo aguardam execução no GitHub; não se deve tratá-las como verificadas.

`@app/cliente/lote` prepara um envelope por registro, limita os envios simultâneos a quatro e respeita a espera informada pelo serviço. O resultado distingue recebidos, falhas e itens não enviados; nenhuma nova operação substitui automaticamente uma que ficou sem resposta. O acompanhamento fica apenas em memória, é filtrado pela conta e continua visível durante a troca de tela. Fechar o documento durante o processamento pede confirmação. No Mac, as telas que usam a fila existente preservam a ordem de entrada; um item ainda na fila não é anunciado como recibo do serviço.

## Janela com alterações por salvar

`useJanelaComRascunho({ dialogoRef, mudou, ocupado, aoFechar })` entrega `fechar`, `finalizar`, `salvo`, `perguntando`, `continuarRef`, `continuar` e `descartar`. `mudou()` lê os campos atuais diretamente no instante da saída; não sincronize um espelho por efeito. Ligue Escape, X e Cancelar a `fechar` e `onClose` a `finalizar`; após recibo aplicado chame `salvo`, que espera a cobertura terminar. Enquanto `perguntando`, mantenha o formulário montado e oculto e mostre `PerguntaDeDescarte` de `@app/ui`. A peça não guarda conteúdo: se é necessária recuperação, combine com `useRascunhoProtegido`. Uma janela só de escolha, sem nada escrito, não pergunta ([ADR 0137](../../docs/adr/0137-janela-com-rascunho.md)).

Janela não se retira por conta própria. Para sair depois de concluir, chame `salvo` (ou `fechar`), e nunca o `aoFechar` que a tela entregou: ele desmonta sem voltar no histórico. Se isso acontecer, a peça passa a entrada que sobrou para a janela de baixo, que continua aberta, mas um Voltar da pessoa pode ficar sem efeito. No roteiro, prove a janela que abre sobre outra assim: confirmar, fechar, abrir de novo, digitar, descartar, e a de baixo continua aberta.
