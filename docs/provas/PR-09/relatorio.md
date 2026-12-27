# PR-09 — prova de autorização

## Resultado

A prova usa `@better-auth/oauth-provider` 1.7.32 e Better Auth 1.7.32, com capacidades e revogação verificadas pelo adaptador local. A decisão aceita o relógio do processo usado pela biblioteca para validade do pedido assinado, do código e dos tokens. O teste de dez minutos simula esse relógio sem esperar o prazo; o código próprio recebe o relógio por parâmetro.

O provedor, isoladamente, aceitou renovar após revogação na tabela própria. A porta consulta concessão e sessão antes de repassar a renovação; a revogação invalida tokens e troca a geração da concessão. Uma resposta de emissão concorrente pode chegar com token depois da revogação: as provas verificam que ele não serve para acesso ou renovação, inclusive depois de nova autorização.

## Critério e evidência

| Critério | Teste ou comando | Resultado observado |
|---|---|---|
| Três clientes cadastrados sem registro aberto | `autorizacao.banco.test.ts`: clientes sintéticos e registro dinâmico | Os três chegaram ao aceite; cadastro aberto recusado. O cadastro sintético é inserido por código no banco de teste. |
| PKCE, aceite, troca e API | `autorizacao.banco.test.ts`: fluxo PKCE e `oauth.banco.test.ts`: rota | Passou; o fluxo usa e valida os exemplos de `contracts/autorizacao/v1`. |
| Nome, conta e capacidades | `autorizacao.banco.test.ts`: tela de aceite | Passou no HTML em processo, com nome e e-mail da conta; nome do cliente é identificado como informação fornecida por ele. |
| Capacidades e revogação | `autorizacao.banco.test.ts`: fluxo e renovação | Remoção da capacidade, revogação e saída recusaram o pedido seguinte com token vigente. A resposta de emissão concorrente pode ocorrer, mas as provas abaixo verificam que os tokens não servem. |
| Timbro publica e não lê tarefas | `autorizacao.banco.test.ts` e `oauth.banco.test.ts` | Publicação em módulo sintético passou; leitura de tarefas reais foi recusada. A API futura de transcrições não existe nesta prova. |
| Código reutilizado, de outro cliente, PKCE ausente, errado ou simples, retorno desconhecido ou parecido, token de outra conta, concorrência | `abuso-autorizacao.banco.test.ts` | Passaram para A e B, salvo isolamento do token exercitado de A contra B. A troca de código repetido foi ensaiada uma vez por conta; ver também as corridas com revogação. |
| Estado trocado | `abuso-autorizacao.banco.test.ts`: cliente sintético | O simulador rejeita estado trocado; o aplicativo Mac e clientes reais ainda não implementam essa conferência aqui. |
| Reuso de renovação | `autorizacao.banco.test.ts` e `abuso-autorizacao.banco.test.ts` | Rotação e reuso derrubaram os tokens da família, para A e B. |
| Pedido após dez minutos | `abuso-autorizacao.banco.test.ts` | Recusado com relógio do processo simulado, conforme a exceção aceita no ADR. |
| Código e token não guardados em claro | `abuso-autorizacao.banco.test.ts` e `log-do-postgres.banco.test.ts` | Códigos e tokens sintéticos não apareceram em claro nas tabelas verificadas, diagnósticos, recibos ou erros; marcadores sintéticos de código e token foram recusados em restrição e não apareceram no log do Postgres. |
| Revogação durante emissão | `abuso-autorizacao.banco.test.ts`: parada na troca e na renovação | Em A e B, nenhum token emitido serviu na API ou na renovação antes ou depois de novo aceite. Na renovação com parada, a biblioteca recusou a operação. |
| Contraprova da geração | Mesmo teste de troca, removendo temporariamente a comparação de geração | Falhou como esperado: após novo aceite, a API respondeu 200 onde se exigia 401. A comparação foi restaurada. |
| Corridas sem parada | `abuso-autorizacao.banco.test.ts`: 50 trocas e 50 renovações | Passaram alternando A e B; respostas com tokens foram testadas após revogação e depois de novo aceite. Não se contou quantas respostas emitiram tokens. |
| Retornos nativos | `abuso-autorizacao.banco.test.ts` e [comparação](retornos.md) | Esquema próprio e loopback `127.0.0.1` passaram no servidor; endereço IPv6 é recusado antes do aceite. |
| Retorno no navegador | `apps/web/e2e-autorizacao/retorno.spec.ts`: Chromium e WebKit do Playwright 1.66.1, sem janela | Entrar, aceitar e recusar. No loopback, um servidor local recebeu `code` ou `error` e o mesmo `state`. No esquema próprio, o navegador tentou o endereço sem bloqueio de política. Com `form-action` só `'self'`, os oito casos caíram nos dois motores. |
| Erro interno | `abuso-autorizacao.banco.test.ts`: console do processo | Saem tipo e código; o detalhe do banco não aparece. Sem `onAPIError.throw` ou sem o envoltório das portas, o teste cai. |

## Proteções e contraprovas

Cada proteção foi desligada sozinha, em cópia de trabalho, e o teste citado caiu.

| Proteção desligada | Teste que caiu |
|---|---|
| Lista fechada de rotas em `/oauth` | nega rotas de cadastro e de criação de clientes |
| Caminhos de cadastro desligados na biblioteca | biblioteca recusa caminhos de cadastro |
| `app_person` sem acesso a `identity` | nenhuma tabela de identity (as tabelas são descobertas no banco) |
| Token vencido, cliente desligado, sessão vencida no acesso | nega tarefas ao Timbro |
| Origem na entrada | mostra entrada ao iniciar autorização |
| Trava de versão no aceite | aceite recusa quando a versão muda |
| Vínculo de geração no acesso | revogação entre consulta e troca |
| Vínculo de geração no acesso e na renovação | renovação parada antes do `INSERT`: depois do novo aceite, o token voltou a servir |
| Troca de geração e apagamento de tokens ao revogar | autoriza cliente com PKCE |
| Recusa de renovação sem linha e com sessão vencida | outro `client_id` no corpo; sessão expirou |

Verificação deste fechamento, com a `construcao` junta (FN-03 e FN-04): `pnpm verificar`, pela fila `vez`, passou em tipos, estilo, fronteiras e 430 testes em 41 arquivos. A compilação do Next passou e inclui a rota `/oauth/[...caminho]`. O teste de navegador não faz parte de `pnpm verificar`: passou nos dez casos.

Testes direcionados: `pnpm vitest run packages/servidor/tests/autorizacao.banco.test.ts packages/servidor/tests/abuso-autorizacao.banco.test.ts packages/servidor/tests/papeis.banco.test.ts apps/web/tests/oauth.banco.test.ts infra/banco/tests/log-do-postgres.banco.test.ts --maxWorkers=4` e `pnpm --filter @app/web autorizacao:testar`, pela fila `vez`.

## Cadastro e atualização

Mac e Timbro devem ser cadastrados pelo serviço em uma lista controlada de aplicativos; agentes devem ser cadastrados por operação autorizada e escolhidos pela pessoa. O cadastro de produção e a gestão de instâncias não foram implementados; apenas três cadastros sintéticos por código existem nos testes. Registro dinâmico está desabilitado e a rota pública não expõe a administração de clientes. O cliente fornece seu nome; esse nome não comprova identidade.

Antes de atualizar qualquer versão do Better Auth ou do provedor, fixar ambas, gerar uma nova migração aditiva se o teste de esquema indicar mudança, e executar os testes de autorização, abuso, isolamento, tokens e `pnpm verificar`. Revisar novamente armazenamento resumido, revogação, concorrência e formato do contrato. A documentação atual é [OAuth Provider](https://www.better-auth.com/docs/plugins/oauth-provider); o resultado depende dos testes da versão fixada, não de suas promessas.

## Não medido e pendente

Não foram medidos entrega de retorno pelo macOS a um aplicativo, Safari e Firefox, a rota servida pelo Next (a prova de navegador usa um servidor HTTP mínimo sobre os mesmos tratadores), clientes MCP reais, desempenho ou comportamento sob carga. A tabela `authorization_code_grant` deve guardar o vínculo enquanto existir token da família e apagá-lo depois; a limpeza desse vínculo entrou depois, e está descrita abaixo, em "Limpeza por prazo". Não foram executadas capturas e aprovação visual nos temas, acessibilidade das telas, nem conferência da tela no Mac. A concessão é preparada no banco de teste. As telas finais, a aprovação visual, o cadastro e a gestão de clientes em produção e a entrega real do retorno no Mac passam a MC02-02. A autorização exige aceite e só usa capacidades efetivamente aceitas; remoção invalida a aprovação correspondente.

## Limpeza por prazo

Feita depois da integração do PR-09. Prazos, papel e limites estão no [ADR 0019](../../adr/0019-autorizacao-unica-de-clientes.md). As provas estão em `packages/servidor/tests/limpeza-identidade.banco.test.ts`, com os tokens que a própria biblioteca emite. Cada contraprova estragou uma coisa de propósito e viu o teste cair:

| Prova | Contraprova que a derruba |
|---|---|
| o vínculo em uso fica, preso pelo acesso ou pelo refresh | leitura do executor restrita na tabela de acesso; e, em outra rodada, na de renovação |
| dentro do prazo nada sai, e o banco recusa apagar antes | política de exclusão sem prazo |
| o banco não apaga vínculo em uso, nem com o comando errado | política do vínculo sem a conferência do token de acesso |
| o vínculo sem código e sem token espera um dia | espera retirada do comando e da política |
| o refresh trocado fica até vencer e ainda derruba a família | apagar também pela data de `revoked` |
| o executor não lê token, código, dono nem e-mail | todas as colunas liberadas em uma tabela |
| apaga em lotes, até acabar | um lote só |
| a falha em uma tabela não impede as outras | a primeira falha encerra a limpeza |
| o login passa como antes com as regras por linha | sem a política do `app_service` em `verification` |

Na primeira versão do teste da família renovada, o acesso novo ainda vivo segurava o vínculo, e esconder o refresh não o derrubava. O teste passou a vencer todos os acessos.

Não foram medidos: tempo e travas da limpeza com muitas linhas, nem a migração sobre uma base com vínculos antigos.
