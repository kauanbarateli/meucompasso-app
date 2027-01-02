# `@app/conta`

Promete a conta mínima (titular e fuso), o cadastro por e-mail e senha, o perfil e seus atalhos, e a consulta `minhaConta`. É apoio: qualquer módulo pode usar, menos o Cofre.
Promete a conta mínima (titular e fuso), o cadastro por e-mail e senha a consulta `minhaConta` e a troca do fuso (`fusoDaConta`, `trocarFuso`, `recusarFuso`). É apoio: qualquer módulo pode usar, menos o Cofre.

| Porta | Promete |
|---|---|
| `interface.tsx` | as telas sem sessão (Entrar, Criar conta, Esqueci a senha), sem rede nem ponte: cada lado passa o que envia e traduz a recusa para `RecusaDaEntrada`; perfil, saudação e acesso à conta pela consulta `minhaConta`; a preferência de menu (`usePreferenciaDoMenu`); a troca do fuso, na linha de Meu perfil, e a `SugestaoDeFuso` |
| `dominio.ts` | os tipos `Conta` e `MinhaConta`, a regra da senha e as listas fechadas do menu, com `destinosVisiveis` |
| `contrato.ts` | o que o cadastro e a consulta aceitam, e os limites |
| `local.ts` | o que o Mac faz com a conta sem serviço: o primeiro acesso e o menu na fila (o perfil não) e a leitura da cópia |
| `servidor.ts` | `cadastrar`, que exige o aceite; `aceitar`; `contaNoServidor`: as consultas `minhaConta` e `preferenciaDoMenu`, o comando `mudarPreferenciaDoMenu`, ler e criar a conta, exportar e excluir os dados |

**Agentes conectados** ([ADR 0125](../../docs/adr/0125-agentes-de-fora-por-mcp.md)): a consulta `agentesConectados` diz o que cada agente de fora pode fazer e quando usou o acesso, e o comando `encerrarAgente` o revoga na hora. O que sai junto, como as propostas pendentes, quem diz é a montagem (`contaComRevogacaoDeAgente`).

**Aparelhos conectados**: a consulta `aparelhosDaConta` lista os apps instalados ligados à conta, o atual primeiro e marcado, e o comando `desconectarOutrosAparelhos` encerra os demais. Os agentes ficam na lista própria, e a sessão do navegador não é um aparelho: pedido pelo navegador, o comando encerra todos os da lista.

## Invariantes

- `minhaConta` devolve `{ nome, email, emailConfirmado, trocaEmailPendente, fuso }` de quem está na sessão, sem parâmetro. Pede a capacidade `conta.ler`, que cliente autorizado nenhum recebe por padrão. Nome e e-mail não entram em sessão, diagnóstico nem recibo ([ADR 0024](../../docs/adr/0024-login-dentro-do-servico.md)).
- O perfil tem uma linha por titular; nome, foto e atalhos alteram-se pelo caminho comum de comandos. A foto só pode apontar para um objeto pronto do titular. Trocar ou remover a foto apaga a anterior na mesma transação, e não há desfazer ([ADR 0148](../../docs/adr/0148-foto-trocada-e-apagada.md)).
- Atalhos guardam HTTPS sem credenciais; LinkedIn e Instagram aceitam somente seus domínios e subdomínios. A ordem é explícita.

- `minhaConta` devolve `{ nome, email, fuso }` de quem está na sessão, sem parâmetro. Pede a capacidade `conta.ler`, que cliente autorizado nenhum recebe por padrão. Nome e e-mail não entram em sessão, diagnóstico nem recibo ([ADR 0024](../../docs/adr/0024-login-dentro-do-servico.md)).
- A conta nunca muda de fuso sozinha. `fusoSugerido` oferece o do aparelho quando é outro que o da conta, por identificador e não pela diferença de horas, e a pessoa ainda não o recusou. Duas grafias da mesma região são o mesmo fuso.
- O dia é o da conta ([ADR 0040](../../docs/adr/0040-fuso-da-conta.md)). `trocarFuso` e `recusarFuso` são só do aplicativo. A recusa fica na conta.
- A prévia da troca mostra o que a casca entregar em `Previa`, como os prazos com hora: este módulo não lê tarefas.
- A busca de cidade não depende de acento. Os nomes em português de fora do Brasil são uma lista própria (`lib/cidades.ts`); o resto sai do identificador que o sistema oferece.
- Não existe conta sem fuso, e o banco recusa região que não conhece. A interface valida a resposta; se o navegador não reconhecer a região, preserva a navegação e mostra a falha no perfil.
- Conta criada pelo cadastro nasce com o aceite da versão atual de cada texto, na mesma transação, com o instante do banco. Quem monta diz quais são as versões. A linha não muda, e repetir não cria outra. Não se guarda endereço de rede nem navegador (LG-03).
- A conta nasce com o e-mail por confirmar e já entra. Painel e Meu perfil mostram aviso dispensável enquanto o endereço não está confirmado. A confirmação exige o código ou link e a sessão da própria conta; no Mac o aviso tem o botão que abre Meu perfil no navegador, diz onde está a caixa de e-mail quando o serviço é o deste Mac e sai sozinho ao voltar ao app. A troca exige senha e só substitui o endereço depois de confirmado. Só um e-mail confirmado pode receber recuperação.
- A senha tem de 8 a 128 caracteres, não é só de espaços, não é o e-mail nem a parte antes do `@`, e não está nas listas de senhas fracas. A comparação não distingue maiúsculas. Tudo se mede na forma NFKC, a que a biblioteca de login guarda, e a identidade a entrega assim no cadastro e na entrada: acento composto ou decomposto é a mesma senha. O mínimo conta o que a pessoa vê (uma bandeira vale um); o máximo conta unidades do JavaScript, como a biblioteca, então 128 emojis não cabem. A regra é conferida antes de o e-mail ser procurado, então a recusa não diz se ele existe.
- Cadastro repetido com o mesmo e-mail e a mesma senha entra na conta que já existe: resposta perdida não duplica nada. Com outra senha, responde só que o e-mail já tem cadastro, sem nome, data nem situação.

## Ameaça, motivo e limite

- **Descobrir quem tem cadastro.** A resposta de e-mail em uso diz que ele existe: é a escolha do produto, para a pessoa saber que deve entrar. Os dois caminhos têm tempos diferentes.
- **Testar senhas pelo cadastro.** O caminho do e-mail em uso confere a senha como a entrada. Não há limite de tentativas nos dois. **O MC03-04 conta os dois caminhos juntos.** Até lá, o cadastro só abre em endereço local (`apps/web`).
- **Senha fraca.** Uma regra de padrão (`@app/base/padroes-de-senha`): um caractere ou um bloco de até 6 repetido até o fim, ou a senha inteira em sequência de números, letras ou teclas de uma fileira, nos dois sentidos; um padrão no meio de uma frase não conta. E duas listas: cerca de 18 mil senhas comuns do pacote `@zxcvbn-ts/language-common` (MIT), refeita por `pnpm senhas:gerar`, e a nossa (`lib/senhas-comuns-br.ts`), uma regra sobre palavras, nomes, times e meses em português seguidos de 123 a 123456, dois dígitos ou um ano de 1950 a 2035, ou a mesma palavra repetida. Só nela, e só para comparar, `@`, `0`, `1`, `!`, `3` e `$` na palavra valem como a, o, i, i, e, s, e sinais no começo, entre a palavra e o número e no fim são ignorados; a senha guardada é a digitada. A senha inteira precisa ter essa forma, e os sinais não podem ser mais da metade dela: uma frase ou um punhado de sinais que contém uma palavra comum é aceito. Nenhuma das duas é um catálogo de vazamentos: outra combinação passa. Ficam só no servidor, e a compilação recusa se a do pacote entrar no que vai ao navegador.
- **Senha.** Vai da rota à biblioteca de login, que guarda só o derivado. Não entra em diagnóstico.
- **Queda no meio do cadastro.** Usuário, credencial e sessão entram numa transação só: pela metade, o e-mail ficaria sem saída, com "já tem cadastro" e senha recusada. O derivado é calculado antes dela, para nenhuma conexão ficar presa; com o e-mail em uso, são dois cálculos por tentativa. A linha da conta vem depois (abaixo).
- **Acesso sem conta.** Se a gravação da conta falhar depois de criado o acesso, a sessão dele só serve para a tela "Antes de continuar" e para sair ([ADR 0026](../../docs/adr/0026-aceite-no-caminho-unico.md)). Aceitar ali, ou repetir o cadastro, cria a conta e grava os aceites juntos. O acesso que passa de um dia sem conta sai na limpeza diária; quem cria a conta segura a linha antes (`hold_current_access`). Vale também para uma conta apagada cujo acesso ficou: a exclusão com prazo (LG-02) precisa tratar.

A seção **Baixar meus dados** confirma a senha do navegador e mostra o andamento, o prazo e as partes da cópia. A casca entrega à seção a porta de pedido e leitura. A sessão e a senha vão na mesma requisição que pede o trabalho. A rota vincula a entrega ao titular durante os sete dias em que a cópia fica pronta. Durante a preparação, a seção mostra quando foi pedida e relê com espera crescente até 30 segundos enquanto está visível; ao voltar à aba, relê de imediato. Depois de uma falha definitiva, informa que os dados permanecem e permite outro pedido. O pacote e a seção informam o que ficou de fora. A decisão sobre os retratos está no [ADR 0033](../../docs/adr/0033-retrato-da-exportacao.md).

A cópia inclui os aparelhos do titular em páginas, com nome, versão do aplicativo e datas de primeiro e último contato e encerramento. O resumo da instalação e as concessões que dão acesso ficam fora do pacote. A leitura usa a projeção da identidade que só devolve os aparelhos do titular.

O roteiro `apps/web/roteiro/exportacao.spec.ts` confere o pedido pelo teclado, a confirmação, as partes numeradas e o prazo. Com `CAPTURAS=1`, a casca em memória grava em `test-results/fidelidade/LG-01` os estados em Claro e Grafite, nas larguras de 1440 e 320 pixels, usando dados sintéticos.

## Recuperação de acesso

O link dura uma hora e vale uma vez. A senha nova obedece à regra do cadastro. A troca em Meu perfil pede a senha atual e uma sessão web da própria conta.

- **Enumeração.** Pedir recuperação tem a mesma resposta com ou sem conta. O serviço faz uma única operação parametrizada para emitir o link, e o envio local é em memória. O limite de tentativas chega com MC03-04.
- **Vazamento e reuso do link.** O banco guarda só o resumo de um valor aleatório, com vínculo à conta e prazo. O endereço é da origem configurada pelo serviço, e o segredo fica no fragmento, que o navegador não manda no pedido da página. Novos pedidos mantêm os links anteriores. Qualquer troca bem-sucedida muda a senha e cancela todos os links daquela conta em uma transação. Um link de uma conta excluída sai pela cascata.
- **Limite do e-mail.** A caixa de desenvolvimento usa só memória e não tem rota de leitura. A produção depende do provedor do OP-03. Quem perdeu acesso ao endereço precisa do atendimento previsto no OP-04.

As duas formas de troca encerram as sessões anteriores, as autorizações de clientes e os aparelhos, e trocam as chaves de rascunho de todos os navegadores na mesma transação. Meu perfil entrega uma sessão nova ao navegador que trocou a senha. A recuperação pede que a pessoa entre com a nova senha. A [decisão de recuperação](../../docs/adr/0050-recuperacao-de-senha.md) explica como a entrada concorrente e a troca usam a mesma credencial. O aviso segue para o e-mail confirmado depois da transação. As sessões expiradas são removidas pela limpeza do executor, com um dia de folga.

- **Resposta atrasada de outra conta.** Renovar muda o prazo no banco e não envia cookie. O identificador HttpOnly emitido na entrada pode ficar até 400 dias no navegador. O banco recusa após 30 dias sem uso. Em uso contínuo por 400 dias, o navegador exige uma nova entrada. Cookies emitidos por versões anteriores conservam seu vencimento original.

A web usa a mesma rota de saída nos Ajustes e no aceite. O serviço já expõe a porta interna `Identidade.aparelhos.encerrar` para encerrar um aparelho ativo. A decisão sobre desligar o acesso local, conservar pendências e retirar a sessão do Chaveiro cabe ao MC02-06.

A exportação da conta inclui os próprios dias e séries de atividade ainda guardados. Na exclusão, os recibos precisam existir até a remoção da conta: o gatilho projeta os que faltam o gatilho apaga os recibos e a cascata apaga os dias da conta.

Preferências e exclusão com prazo chegam em tickets próprios. Testar: `pnpm vitest run modules/conta apps/web`.
A aparência é da conta e pode ser alterada nos Ajustes das duas cascas. A leitura ao voltar ao foco busca a escolha atual; sem rede permanece a última aparência aplicada, e a gravação pede conexão. A primeira pintura usa somente as escolhas guardadas no aparelho. Exclusão com prazo chega em ticket próprio. Testar: `pnpm vitest run modules/conta apps/web`.

A preferência de menu (formato, atalhos do menu, grupos recolhidos e resumos) é da conta, numa linha própria, para não disputar a versão com a aparência: sem escolha vale a Cápsula, e os destinos e grupos são listas fechadas ([ADR 0142](../../docs/adr/0142-preferencia-de-menu-da-conta.md)). Área oculta ou desativada é pulada sem mudar a escolha. Na web o menu sai no primeiro desenho com os dados da sessão; no Mac, pelo último menu guardado na cópia, e a mudança sem internet espera na fila. Sai na exportação e na exclusão da conta.

A capa do Painel pertence à conta. A escolha (dez gravuras, sem imagem ou foto própria, [ADR 0150](../../docs/adr/0150-capas-prontas.md)) fica à parte da foto: trocar a escolha guarda a foto, enviar outra apaga a anterior ([ADR 0148](../../docs/adr/0148-foto-trocada-e-apagada.md)), `apagarFotoDaCapa` apaga a que está guardada, e sem arquivos no servidor a foto própria não é oferecida ([ADR 0143](../../docs/adr/0143-imagem-do-topo-do-painel.md)). A foto é uma imagem privada conferida, com foco normalizado; a alteração só aponta para arquivo pronto do titular. A herança por perfil e os limites estão no [ADR 0085](../../docs/adr/0085-imagem-do-painel.md).

O envio da foto do perfil só é oferecido quando o serviço responde `photo_available: true` em `capaDoPainel`. A tela pede essa leitura com `somenteServico`: a cópia do Mac não responde por ela, e sem o sinal ou com a leitura em falha não há botão. A foto que já existe continua removível.

O onboarding guarda a etapa atual, etapas concluídas e puladas e o instante de conclusão pelo caminho comum de comandos. Contas existentes na migração já estão concluídas; contas novas começam nas boas-vindas. O nome preferido é opcional e aparece na saudação. A linha do onboarding nasce com a conta, por gatilho. O Mac mantém cópia dos dois registros e fila só do onboarding (o perfil é gravado direto; o envio recusado é descartado e vale o da conta); ambos saem na exportação e exclusão da conta.
