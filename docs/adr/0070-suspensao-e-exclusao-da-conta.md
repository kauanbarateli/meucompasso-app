# Suspensão reversível antes da exclusão da conta

**Em construção.** A decisão de LG-02 prevê uma espera de sete dias antes da exclusão definitiva. O pedido e o vencimento ficam juntos em `accounts`; desistir limpa as duas marcas. Nenhum módulo, conexão ou aparelho é apagado ou revogado durante a espera.

**Ameaça:** uma operação concorrente ou trabalho já tomado alterar dados depois da suspensão, ou uma suspensão atingir outra conta. **Motivo:** a verificação deve acontecer na abertura da transação do titular, com a linha da conta ordenando suspensão e gravações; a fila não deve tomar trabalhos suspensos nem descartá-los. **Limite:** o esquema e a prova inicial não implementam essa guarda, o pedido nem a desistência. A suspensão não deve ser exposta até esses caminhos estarem completos e provados.

A exclusão efetiva, o papel próprio, o marcador de restauração e a limpeza do Mac pertencem às etapas seguintes. Os prazos e os estados devem usar o relógio recebido pelo serviço; as chamadas externas não seguram uma transação aberta.


Ao desistir, a mesma transação empurra o último contato dos aparelhos não encerrados e ainda válidos no instante da suspensão pelo tempo suspenso, sem passar do instante da desistência. Um aparelho já vencido ou encerrado não volta, e a retirada das marcas impede repetir o ajuste. **Ameaça:** a espera fazer um aparelho perder o prazo sem uso, ou uma repetição lhe dar tempo extra. **Motivo:** conservar apenas o prazo que restava. **Limite:** a operação depende do relógio do serviço e do banco; uma credencial externa que tenha expirado por regra do fornecedor não é restaurada pelo aplicativo.

A folga de repetição da renovação não é alongada pela suspensão. Se a resposta de uma troca anterior se perdeu e a folga terminou, o reuso encerra o aparelho e o Mac pede nova entrada, sem apagar sua cópia ou fila. **Ameaça:** prolongar a resposta repetível também daria mais tempo a quem possui o token anterior. **Limite:** essa pessoa precisa entrar de novo, e as provas de preservação e isolamento precisam passar antes da entrega.

A renovação consulta a suspensão sem manter trava; o uso do acesso é recusado na transação da pessoa. Uma renovação concorrente pode emitir um par durante a suspensão, que só volta a servir após a desistência. **Ameaça:** prender todas as conexões ao chamar a identidade enquanto se segura a conta. **Motivo:** separar emissão de autorização de uso. **Limite:** a exclusão final deve remover identidade e credenciais atomicamente e provar que uma renovação atrasada não deixa linhas órfãs.
