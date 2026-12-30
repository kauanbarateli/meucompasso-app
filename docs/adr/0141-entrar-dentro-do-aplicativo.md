# Entrar e criar conta dentro do aplicativo

**Aceito.** Muda uma decisão do [ADR 0029](0029-aparelho-com-vida-propria.md): o app de Mac passa a entrar na própria janela. O navegador continua como alternativa, para quem usa o gerenciador de senhas nele, e para o Google e a exclusão da conta. A chave do ClickUp passou a ser colada no app pelo [ADR 0145](0145-chave-do-clickup-dentro-do-aplicativo.md).

## Decisão

Rotas próprias do aplicativo (`/api/aplicativo/*`) conferem a senha e devolvem um **código de uso único**, preso ao PKCE do app. O par do aparelho sai na troca que já existe, com o mesmo registro de aparelho, Chaveiro e renovação.

Cada rota chama por dentro a mesma rota da web. Limite de senha, desafio, cota de cadastro, senha vazada, aceite e versão mínima são os de lá, sem segunda regra e sem limite mudado.

A alternativa (o Swift refazer os passos do navegador com uma sessão que não persiste) reusaria as mesmas rotas, mas poria cookie, página de aceite e redirecionamentos dentro do app, que teria de ler HTML.

## Ameaça, motivo e limite

- **Página da web usando a rota.** O pedido com `Origin`, `Cookie`, `Authorization` ou `Sec-Fetch-*` é recusado; o navegador manda `Origin` em todo POST. **Limite:** um programa nativo imita o app. Contra ele valem a senha, o desafio e os limites, os mesmos de quem abre o site.
- **Senha no caminho.** Vai da página ao Swift pelo canal privado da ponte e do Swift ao serviço, só na origem fechada. Não entra em fila, banco local, registro, diagnóstico, erro nem endereço. **Limite:** quem digita na janela do app confia no app; o navegador mostrava o endereço do serviço, o app não.
- **Código interceptado.** Não serve sem o verificador, que não sai do Swift. O endereço de retorno é fixo e ninguém ouve nele.
- **Sem tela de aceite do aplicativo.** Digitar a senha no próprio app é o aceite, e as capacidades são as mesmas da lista fechada. A tela do app deve dizer que ele abre o Cofre quando a conta tiver acesso. Outros clientes e agentes continuam com a tela.
- **Sessão da entrada.** O cookie nunca sai do serviço, e a sessão só existe para emitir o código: quando ele não sai, é encerrada na hora; trocado o código, é apagada; sem troca, vence junto com ele, em 10 minutos. O aparelho não depende dela (ADR 0029). Ela é marcada no banco para que apagá-la não conte como saída: não tranca o Cofre aberto em outro lugar. Não aparece para a pessoa, que só vê aparelhos.
- **Limite da biblioteca de login.** Ela conta por endereço e, sem ele, soma as tentativas de todas as pessoas. O pedido refeito por dentro, no app e na entrada do navegador, leva o endereço do cabeçalho configurado (`CABECALHO_DE_REDE`), que também passa a ser o que a biblioteca lê nas outras rotas. Recusa dela não conta como senha errada. **Limite:** sem o cabeçalho configurado, a contagem continua somada.
- **Conta que não existe e senha errada** dão a mesma resposta, pela mesma rota da web.
- **Resposta perdida no cadastro.** Repetir com o mesmo e-mail e senha entra na mesma conta.
- **Conta suspensa** (exclusão pedida) não entra pelo app: desistir é no navegador.

## Revisão de 30/12/2026 · MS-29

A pedido do responsável pelo aplicativo em Ajustes 01, a entrada e o cadastro no Mac deixam de exibir a frase sobre manter o acesso e abrir o Cofre. Esta revisão substitui a exigência de exibir a frase no item “Sem tela de aceite do aplicativo”. O aceite, a sessão e as permissões continuam iguais.

Os links para os Termos de uso e a Política de Privacidade continuam disponíveis. Os Termos v1 tratam da conta e da senha. A Política v2 descreve a cópia local no Mac e informa que o Cofre está desligado. A frase retirada não consta dos Termos v1. Antes de habilitar o Cofre, rever a informação sobre o acesso pelo app nos textos de aceite.
