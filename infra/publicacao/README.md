# Publicação

Publica e volta uma versão. O como fazer está em [docs/operacao](../../docs/operacao/README.md); os parâmetros, em [infra/ambientes](../ambientes/README.md).

| Porta | Promete |
|---|---|
| `publicar.ts` | os passos, na ordem, parando no primeiro que falha |
| `voltar.ts` | a versão imediatamente anterior no ar, sem mexer no banco |
| `consertar.ts` | resolve uma publicação indeterminada, e confere o ambiente depois de restaurar o banco |
| `conferir-pendencia.ts` | recusa se o ambiente tem publicação indeterminada. Só lê |
| `alvo.ts` | nenhum ambiente por padrão, e endereço que confere com a impressão |
| `migracoes.ts` | recusa o que não é só aditivo, com arquivo e linha |
| `segredos.ts` | acha segredo em arquivos, histórico e código entregue, sem mostrar o valor |
| `dormindo.ts` | um banco que demora a acordar, para os ensaios |
| `ensaio.ts` | o ensaio de ponta a ponta, com `compose.yaml` |

A regra de aprovar é uma só, pura, em `lib/aprovacao.ts`; `lib/aprovar.ts` lê os fatos, julga e aprova, e é o único que chama a aprovação. `lib/pendencia.ts` cuida dos pedidos e de apagar a pendência, e `lib/registro.ts`, do que fica gravado.

A hospedagem entra por `lib/hospedagem.ts`: instala sem pôr no ar, promove, aprova, volta e tira do ar. Há dois adaptadores, o desta máquina (`lib/hospedagem-local.ts`) e o da Vercel (`lib/hospedagem-vercel.ts`), que escreve pelo programa `vercel` e lê pela API. `tests/vercel-falso.ts` faz o papel do programa, da API e dos endereços nos testes e no ensaio; o que ele supõe está no [relatório](../../docs/provas/OP-01/relatorio.md#o-que-só-a-conta-confirma).

## Invariantes

- A senha de quem migra não chega ao serviço publicado, nem a verificar, compilar e testar.
- Nenhuma saída traz segredo, endereço de banco nem mensagem de erro de migração.
- Segredo e token nunca vão como argumento de programa: ambiente ou entrada padrão.
- Nada vai ao ar sem ter passado na conferência de saúde no próprio endereço.
- O que está no ar tem três respostas. "Não sei" nunca vale como "nada": nada avança, e a pendência fica gravada no banco do ambiente (`publicacao.pendencia`, que nenhum papel do serviço enxerga).
- A aprovação é de uma implantação, e só vem depois de o domínio responder saudável por ela mesma. Instalar o mesmo código de novo pede aprovação nova: as variáveis podem ser outras.
- A prova é versão e implantação, gravada em `publicacao.provadas` só quando este comando aprova. No primeiro ambiente, a saúde lida na hora é a prova; no que depende de outro, vale a prova gravada ou o que está no ar e aprovado no anterior.
- Um ambiente só aceita versão aprovada no anterior e ainda atendendo lá ([por quê](#a-produção-recusa-o-que-o-ensaio-já-trocou)).
- A pendência nasce antes de qualquer mudança fora do banco, e só `liberar`, em `lib/pendencia.ts`, a apaga. Nenhuma versão atende sem aprovação e sem pendência: `tests/pendencia.banco.test.ts` corta cada passo de publicar e de voltar.
- A pendência guarda operação, versões e horas. Resposta de fora não entra nela nem na tela.
- O que um retorno mandou tirar fica em `publicacao.tiradas` até alguém o confirmar pelo nome. Nem `consertar` o aprova.
- Todo comando com banco começa por trazer para ele o que só a hospedagem guardou: o retorno feito com o banco fora do ar e a aprovação que ficou sem prova.
- Uma publicação por vez em cada banco, pela trava do próprio Postgres.
- Só se para processo que se reconhece como ligado por aqui.

## A produção recusa o que o ensaio já trocou

Se o ensaio já atende a versão B, publicar A na produção é recusado, mesmo que A tenha passado lá antes. A aprovação sozinha não basta: ela pode ser uma que o retorno não conseguiu retirar, e o que prova que uma versão continua boa é ela estar atendendo, aprovada. Recusa também se a última troca do ensaio está em andamento ou é um retorno que falhou.

O caminho: publique A de novo no ensaio (`--versao <commit>`) e, passando, publique na produção. Se A foi tirada do ensaio por um `voltar`, antes é preciso [confirmá-la pelo nome](../../docs/operacao/voltar.md#a-versão-que-você-mandou-tirar).

O ensaio é lido de novo imediatamente antes de a produção promover. No workflow, ensaio e produção estão no mesmo grupo de concorrência e não rodam juntos; um segundo pedido na fila pode cancelar o que ainda esperava, e aí é pedir de novo. A produção também depende de um passo que lê, com o segredo do ensaio, se lá há pendência: é o que segura um retorno que a hospedagem recusou sem registrar.

## O que conta como falha

Cobrimos uma causa de cada vez: o processo cortado em qualquer ponto, a resposta perdida, o efeito atrasado, o banco fora do ar e a hospedagem recusando tudo. Duas causas independentes ao mesmo tempo ficam fora, e o que se vê e se faz é isto:

| Ao mesmo tempo | O que se vê | O que fazer |
|---|---|---|
| Banco fora do ar e a hospedagem recusando a troca ou a retirada da aprovação | `voltar` diz que nada ficou anotado e que a versão continua aprovada | não publique na produção. Com o banco de volta, rode `voltar` de novo e depois `consertar` |
| Versão que não passa na saúde e o banco fora do ar durante o retorno automático | o comando seguinte lê o retorno na hospedagem e põe a versão nas tiradas, como se alguém a tivesse mandado sair | publique uma correção, ou confirme a versão pelo nome |
| Dois retornos seguidos com o banco fora do ar | a hospedagem só conta o último, e a versão que saiu no primeiro não entra nas tiradas | rode `voltar` de novo com o banco no ar, e não publique aquela versão |
| Alguém agindo no painel da hospedagem enquanto a produção publica | nada: sobra a janela de segundos entre a leitura do ensaio e a promoção | não mexa no ensaio enquanto a produção publica |
| Hospedagem recusando tudo no ensaio e publicação da produção feita à mão, fora do workflow | a produção aceita a versão que continua aprovada no ensaio | antes de publicar à mão, rode `node infra/publicacao/conferir-pendencia.ts --alvo ensaio --confirmar ensaio` com o banco do ensaio |

Aconteceu o que nenhuma linha nem mensagem explica: não publique na produção, olhe o painel, rode `voltar` e depois `consertar`, começando pelo ensaio.

## Exceções de migração

`migracoes-aceitas.json` são as exceções, cada uma com o motivo: a migração, pelo nome e pelo resumo do conteúdo juntos, e o par de arquivos com o mesmo horário, pelos dois nomes.

A recusa protege a versão que está no ar. Até a primeira publicação na produção não há nenhuma, e quem integra pode aceitar uma migração, por nome, resumo e motivo. Depois dela a lista fecha: na produção, migração pendente que só passaria por uma exceção é recusada, e o caminho é só o aditivo, em duas etapas. Regra em tabela que já existe nasce `NOT VALID` em um arquivo, e o `VALIDATE` vem em outro, como em `202612260405_posse_arquivos.sql` e `202612260406_validar_posse.sql`.

## Testar

`pnpm vitest run infra/publicacao` (os `*.banco.test.ts` precisam do Docker). O ensaio, longo, roda à parte: `node infra/publicacao/ensaio.ts --registro docs/provas/OP-01/ensaio.md`. Ele passa os passos pesados pela fila de `PUBLICACAO_FILA`, quando há uma. Para não prender a máquina, `--etapa <nome>` faz uma parte por vez (sem nome válido, ele lista as etapas em ordem); entre elas ficam os contêineres e os servidores, e `--etapa fim` desliga. Basta um repositório com um commit: a versão anterior do ensaio é o próprio `HEAD`, e as outras duas ele cria. A etapa `workflow` segue o `publicar.yml`; numa cópia sem `.github`, aponte um arquivo com `--fluxo`.
