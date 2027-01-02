# Retornos de clientes nativos

A [RFC 8252, seções 7 e 8](https://www.rfc-editor.org/rfc/rfc8252.html) recomenda navegador externo e PKCE. Para loopback em cliente nativo, o servidor aceita a porta escolhida pelo sistema, mantendo o endereço IP e o caminho cadastrados. O teste `aceita retornos nativos cadastrados e apenas porta variável no loopback` cobre A e B, aceitação e rejeição de caminhos parecidos. Ele exercita o servidor em processo. `pnpm --filter @app/web autorizacao:testar` repete o aceite no Chromium e no WebKit. Nenhum dos dois mede a entrega do retorno pelo macOS a um aplicativo.

Do loopback, só `127.0.0.1` é atendido: a tela de aceite recusa todo endereço IPv6, pelo motivo escrito no [ADR 0019](../../adr/0019-autorizacao-unica-de-clientes.md).

| Retorno | Ameaça e limite |
|---|---|
| Esquema próprio | Outro aplicativo pode registrar o mesmo esquema e receber ou impedir o retorno. PKCE impede a troca do código sem o verificador, mas não impede interrupção ou engano da pessoa. |
| IP de loopback | Outro aplicativo local pode tentar ocupar a porta ou interceptar o retorno, conforme o sistema. O cliente abre somente na interface local, usa porta efêmera, confere estado e PKCE e fecha a escuta após o retorno. |
| HTTPS associado ao aplicativo | A associação de domínio e aplicativo pelo sistema reduz a interceptação do retorno. PKCE e estado continuam necessários; a associação no Mac ainda não foi medida aqui. |

Recomendação: Mac e Timbro usam HTTPS associado ao aplicativo quando a associação de domínio estiver disponível e verificada; até isso, loopback com porta efêmera. Agentes locais usam loopback com porta efêmera; agentes em outro ambiente precisam de retorno HTTPS previamente cadastrado para esse ambiente. Registro aberto não faz parte desta prova. Cada cliente deve verificar o estado recebido antes de usar o código.
