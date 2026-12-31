# Política de privacidade, versão 3 (rascunho)

Só o que muda em relação à versão 2. Ainda não vale: a versão 2 continua no site, sem alteração, e nada disto liga antes da aprovação.

## Em resumo

- Fotos, capas e arquivos enviados passam a ser guardados pela Neon, nos **Estados Unidos (Virgínia do Norte)**. O que você escreve continua no Brasil.
- A busca de capas de livros passa a consultar a Open Library, dos Estados Unidos, só com título, autor ou ISBN.

## Trecho por trecho

### Em poucas palavras

Trocar o terceiro parágrafo por:

> O que você escreve e os arquivos que você envia não são cifrados de ponta a ponta: quem opera o serviço tem como ler o que está no banco de dados e no lugar dos arquivos.

### O que ainda não está ligado

Trocar o primeiro parágrafo por:

> Por enquanto o serviço não envia e-mail, não se conecta ao Google, não usa inteligência artificial e não abre o Cofre.

### O que guardamos sobre você

Acrescentar:

> **Sua foto de perfil, a foto do topo do Painel e as capas dos seus projetos.**
> Para quê: mostrar a imagem onde você a colocou.
> Prazo: a foto de perfil fica até a conta ser excluída, inclusive as que você trocou ou removeu. A foto do Painel e a capa de um projeto saem quando você as troca ou remove, e quando a conta é excluída. A capa de um projeto excluído sai depois dos 30 dias em que dá para desfazer. A remoção do arquivo não é na hora.

### Quem recebe os seus dados

No item "Neon: banco de dados", trocar o que ela recebe por:

> Recebe: o que o serviço guarda, listado acima, menos o conteúdo dos arquivos enviados.

Trocar o item "Armazenamento privado de arquivos" por:

> **Neon: armazenamento de arquivos.** Guardar e entregar as fotos, as capas e os arquivos que você envia. País do processamento: Estados Unidos (Virgínia do Norte). A Neon não diz de quais países a equipe dela pode acessar. Recebe: o conteúdo dos arquivos, guardado num endereço interno sem nome nem sentido, e os dados da conexão de quem envia ou baixa, inclusive o endereço de rede e o navegador.

Acrescentar (entra quando a busca de capas for ligada):

> **Open Library (Internet Archive, organização sem fins lucrativos dos Estados Unidos):** procurar capas de livros. País do processamento: ela não informa nas páginas que consultamos. Recebe: o título, o autor ou o ISBN do livro procurado, enviados pelo nosso servidor, sem o seu nome, e-mail, conta ou endereço de rede.

### Cópias de segurança

Trocar os dois parágrafos por:

> Ainda não fazemos cópia de segurança do serviço. Se o banco de dados ou o lugar dos arquivos se perderem, o que você escreveu e enviou pode se perder junto: guarde em outro lugar o que não pode perder.
>
> A Neon, que guarda o banco e os arquivos, mantém um histórico curto das mudanças (6 horas no plano gratuito) que permite voltar a um momento anterior. Ela informa ainda que conserva por 30 dias versões anteriores dos arquivos dela, para a recuperação dela própria, que não podemos usar. O que você apagou pode continuar nesses lugares por esse tempo. Ela não diz, nas páginas que consultamos, se esses prazos valem do mesmo modo para os arquivos que você envia.

### Lista completa

No parágrafo de abertura, tirar "arquivos" da frase sobre o que ainda não está ligado:

> O que depende de e-mail, Google, inteligência artificial ou Cofre só é guardado quando essa parte estiver ligada, e por enquanto não está.

Nos itens de arquivo (nome e finalidade, conferência do conteúdo e endereço interno), trocar o prazo por:

> No Drive, até a exclusão da conta, o esvaziamento da lixeira ou a limpeza dos itens que completaram trinta dias nela. Fora do Drive, a foto de perfil fica até a exclusão da conta; a foto do Painel e a capa de projeto, até você as trocar ou remover, ou até a exclusão da conta. O envio sem uso pode ter seus bytes removidos após 24 horas, respeitado o prazo do envio.

## Conferir antes de aprovar

- Os termos do Internet Archive não abriram na leitura automática: falta uma pessoa ler o que eles dizem sobre registro dos pedidos (https://archive.org/about/terms.php).
- O texto supõe que a imagem da capa também passa pelo nosso servidor. Se a busca carregar a imagem direto da Open Library, o seu endereço de rede chega a ela e o texto precisa mudar.
- A foto de perfil antiga não é apagada quando você troca ou remove. Se preferir que seja, é uma correção pequena, e o prazo acima muda junto.

## Para quem publicar

- A versão 3 entra em `apps/web/legal/`, e a entrada de armazenamento em `apps/web/servidor/fornecedores.ts` muda junto: o teste dos textos compara as duas listas.
- A entrada da Open Library vai junto com o conector dela, não antes.
