# Login dentro do serviço

**Proposta.** O login usa a biblioteca Better Auth dentro do nosso serviço, com as tabelas em um esquema próprio do mesmo banco. O Neon oferece a mesma biblioteca já administrada por ele. Preferimos rodá-la por três motivos: os testes de entrada e isolamento funcionam sem rede, as contas voltam junto com o resto em uma restauração e as mensagens do login passam pela nossa fila.

Em troca, atualizar a biblioteca e migrar as tabelas dela é trabalho nosso. A sessão fica atrás de uma porta de identidade, e as chamadas são as mesmas nos dois modos, o que mantém a troca possível.

## Nome e e-mail para a própria pessoa

O papel da pessoa continua sem uso do esquema da identidade. A tela recebe nome e e-mail por uma função do banco, `current_owner_profile()`, que roda como quem a criou (`SECURITY DEFINER`, com `search_path` fixo), não recebe identificador e devolve só as duas colunas do titular da transação. Só `app_person` a executa. A leitura usa a conexão que a consulta já segura: pedir outra ao grupo da identidade travaria com muitos pedidos juntos.

- **Ameaça:** uma consulta que escolha de quem ler, ou o papel da pessoa lendo sessões e senhas.
- **Limite:** o titular é o `app.owner_id` da transação, o mesmo em que as políticas de linha confiam. Quem escreve SQL livre como `app_person` escolhe o titular, na função como nas tabelas.
- A consulta pede a capacidade `conta.ler`, separada das dos módulos.
