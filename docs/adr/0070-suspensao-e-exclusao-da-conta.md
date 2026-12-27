# Suspensão reversível antes da exclusão da conta

**Em construção.** A decisão de LG-02 prevê uma espera de sete dias antes da exclusão definitiva. O pedido e o vencimento ficam juntos em `accounts`; desistir limpa as duas marcas. Nenhum módulo, conexão ou aparelho é apagado ou revogado durante a espera.

**O pedido.** Confirma a senha e grava as duas marcas só por função (`pedir_exclusao_atual`); o papel da pessoa não escreve nessas colunas. Ao aceitar, o serviço envia um aviso por e-mail com a data e o caminho para desistir, e falha do correio não desfaz o pedido. **Ameaça:** alguém com a sessão aberta e a senha pedir sem o dono saber. **Limite:** quem controla também a caixa de e-mail recebe o aviso no lugar dele.

**Quem não lembra a senha.** A recuperação continua valendo durante a espera, até o prazo (`conta_recuperavel`). Recuperar não desiste sozinho: depois de entrar, a pessoa vê só a data e a opção de desistir. **Ameaça:** a suspensão trancar fora justamente quem precisa desistir, ou um link de recuperação reativar a conta sem a pessoa querer. **Limite:** vencido o prazo, ou aberta a exclusão, não há recuperação; e com a cópia atrasada (OP-11) o e-mail de recuperação não sai até a retomada. O pedido e a desistência continuam funcionando nessa pausa; a exclusão de fato espera junto da fila.

**Sem onde anotar, não há pedido.** A seção só aparece, e o pedido só é aceito, quando o serviço tem o registro de exclusões; sem ele o pedido é recusado, nenhuma exclusão abre e o caminho continua sendo o contato. **Ameaça:** prometer na tela um apagamento que não vai acontecer. No computador, `EXCLUSOES_ARQUIVO` liga um registro em arquivo para testar a tela inteira, e o serviço recusa subir se o endereço não for local.

**Ameaça:** uma operação concorrente ou trabalho já tomado alterar dados depois da suspensão, ou uma suspensão atingir outra conta. **Motivo:** a verificação deve acontecer na abertura da transação do titular, com a linha da conta ordenando suspensão e gravações; a fila não deve tomar trabalhos suspensos nem descartá-los. **Limite:** a suspensão não deve ser publicada antes de as provas dela e da exclusão passarem.

Os prazos e os estados usam o relógio recebido pelo serviço; as chamadas externas não seguram uma transação aberta.


Ao desistir, a mesma transação empurra o último contato dos aparelhos não encerrados e ainda válidos no instante da suspensão pelo tempo suspenso, sem passar do instante da desistência. Um aparelho já vencido ou encerrado não volta, e a retirada das marcas impede repetir o ajuste. **Ameaça:** a espera fazer um aparelho perder o prazo sem uso, ou uma repetição lhe dar tempo extra. **Motivo:** conservar apenas o prazo que restava. **Limite:** a operação depende do relógio do serviço e do banco; uma credencial externa que tenha expirado por regra do fornecedor não é restaurada pelo aplicativo.

A folga de repetição da renovação não é alongada pela suspensão. Se a resposta de uma troca anterior se perdeu e a folga terminou, o reuso encerra o aparelho e o Mac pede nova entrada, sem apagar sua cópia ou fila. **Ameaça:** prolongar a resposta repetível também daria mais tempo a quem possui o token anterior. **Limite:** essa pessoa precisa entrar de novo, e as provas de preservação e isolamento precisam passar antes da entrega.

A renovação consulta a suspensão sem manter trava; o uso do acesso é recusado na transação da pessoa. Uma renovação concorrente pode emitir um par durante a suspensão, que só volta a servir após a desistência. **Ameaça:** prender todas as conexões ao chamar a identidade enquanto se segura a conta. **Motivo:** separar emissão de autorização de uso. **Limite:** a exclusão final deve remover identidade e credenciais atomicamente e provar que uma renovação atrasada não deixa linhas órfãs.

## A exclusão de fato

Vencida a espera, ou pelo trabalho diário na conta separada há trinta dias (`excluirAgora`, que o banco confere de novo), o serviço abre uma linha em `account_erasures` e percorre as etapas, gravando cada uma: marcador, revogações nos provedores, módulos, serviço e, por último, conta e identidade. Cada etapa pode repetir. Uma vez aberta, desistir é recusado. Cada passo toma a vez pela versão da linha, e um executor atrasado não grava. O executor não lê a fila das exclusões nem as datas das contas: toma a vez e a devolve por função (`tomar_exclusao`, `adiar_exclusao`).

**Ameaça:** parar no meio e deixar dado sem dono; dois executores; uma renovação, troca de senha ou entrada no intervalo. **Motivo:** a linha de `accounts` é travada primeiro em cada transação, e a última apaga o que restar, a conta e a identidade juntas, com `identity.user` travada. **Limite:** entre as etapas, a pessoa não entra na conta, mas parte dos dados já saiu e não há volta.

**Papel.** `app_eraser` herda o que `app_person` alcança, ganha `DELETE` só onde ela não tem, sempre preso ao titular por política, e não tem `BYPASSRLS`. A linha da conta sai por `delete_current_account()`, que deixou de ser da pessoa. **Ameaça:** a exclusão alcançar outra conta, ou quem usa o papel da pessoa apagar a conta sem senha e sem espera. **Limite:** quem controla o processo do serviço controla todos os papéis dele. Tabela nova onde a pessoa não apaga precisa dar o acesso ao papel na própria migração; o teste da conta com dados reprova quem esquecer.

**Módulos.** A ordem sai das referências entre as tabelas do banco, e não da lista: quem referencia é apagado antes, e um círculo entre módulos reprova. Cada um declara `excluirDoTitular`; quem revoga declara também `revogacoes`, com os tipos de trabalho que a fila continua atendendo na conta em exclusão. A revogação sem resposta é tentada por sete dias, contados da entrada na etapa das revogações; depois a exclusão segue e fica o registro `revogacao_abandonada`, sem conteúdo. **Limite:** o acesso no provedor pode continuar até ele mesmo o expirar.

**Marcador.** Antes de apagar, o identificador da conta é anotado fora do banco pela porta `RegistroDeExclusoes`, no formato que a recuperação reaplica. **Ameaça:** uma restauração trazer a conta de volta. Se a anotação falha, nada é apagado e a etapa tenta de novo. **Limite:** o armazenamento real entra com o OP-06; até lá, a montagem de produção não tem o registro, não oferece a exclusão e não abre nenhuma. Uma exclusão já aberta por um processo que tinha o registro fica parada em `marcador_ausente`. A anotação antecede a exclusão: se o banco se perder entre as duas, a conta suspensa sai na restauração.

**Arquivos.** Apagar as chaves leva cada uma para a fila de remoção, que repete o que o armazenamento recusar. A exclusão termina antes de os bytes saírem.

**Depois.** Ficam o marcador, as cópias de segurança até vencerem, os resumos de endereço de e-mail e as contagens nos prazos deles, e o resumo dos códigos de aplicativo que já não valem, sem conta, por ao menos trinta dias, para o Mac ouvir `conta_excluida` e apagar a cópia. **Limite:** o aparelho que voltar depois disso, ou depois de uma restauração de cópia anterior à exclusão (os códigos não voltam), ouve `invalid_grant` e conserva a cópia local.
