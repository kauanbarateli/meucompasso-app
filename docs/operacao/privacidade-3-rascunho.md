# Política de privacidade, versão 3 (rascunho)

Só o que muda em relação à versão 2. Ainda não vale: a versão 2 continua no site, sem alteração, e nada disto liga antes da aprovação.

## Em resumo

- Fotos, capas e arquivos enviados passam a ser guardados pela Neon, nos **Estados Unidos (Virgínia do Norte)**. O que você escreve continua no Brasil.
- A Biblioteca guarda a leitura que está em andamento.
- A meta de um hábito pode dizer em que dias da semana, e isso é guardado.
- A foto de perfil e a foto do topo do Painel que você troca ou remove são apagadas.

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
> Prazo: cada imagem fica até você a trocar ou remover, ou até a conta ser excluída. No Painel, escolher uma gravura ou “sem imagem” guarda a sua foto. A capa de um projeto excluído sai depois dos 30 dias em que dá para desfazer. A remoção do arquivo não é na hora.

No item "Seus hábitos", trocar "meta da semana" por:

> meta da semana e os dias escolhidos para ela

No item "Seus livros, filmes, séries e o histórico da Biblioteca", trocar o para quê por:

> Retomar a obra e acompanhar a página, o episódio, o minuto e o ritmo de leitura e contar o tempo da leitura em andamento.

### Quem recebe os seus dados

No item "Neon: banco de dados", trocar o que ela recebe por:

> Recebe: o que o serviço guarda, listado acima, menos o conteúdo dos arquivos enviados.

Trocar o item "Armazenamento privado de arquivos" por:

> **Neon: armazenamento de arquivos.** Guardar e entregar as fotos, as capas e os arquivos que você envia. País do processamento: Estados Unidos (Virgínia do Norte). A Neon não diz de quais países a equipe dela pode acessar. Recebe: o conteúdo dos arquivos, guardado num endereço interno sem nome nem sentido, e os dados da conexão de quem envia ou baixa, inclusive o endereço de rede e o navegador.

### Cópias de segurança

Trocar os dois parágrafos por:

> Ainda não fazemos cópia de segurança do serviço. Se o banco de dados ou o lugar dos arquivos se perderem, o que você escreveu e enviou pode se perder junto: guarde em outro lugar o que não pode perder.
>
> A Neon, que guarda o banco e os arquivos, mantém um histórico curto das mudanças (6 horas no plano gratuito) que permite voltar a um momento anterior. Ela informa ainda que conserva por 30 dias versões anteriores dos arquivos dela, para a recuperação dela própria, que não podemos usar. O que você apagou pode continuar nesses lugares por esse tempo. Ela não diz, nas páginas que consultamos, se esses prazos valem do mesmo modo para os arquivos que você envia.

### Lista completa

No item "Quantas vezes por semana é a meta de cada hábito, e desde quando.", trocar o nome por:

> Quantas vezes por semana e, se você escolher, em que dias é a meta de cada hábito, e desde quando.

Acrescentar depois do item "Os livros, filmes e séries que você cadastrou":

> **A leitura em andamento: o livro, a hora em que começou ou parou e o tempo contado.**
> Para quê: contar o tempo enquanto você lê, mesmo com o app fechado.
> Prazo: até você terminar ou descartar a leitura, excluir o livro ou excluir a conta.

No parágrafo de abertura, tirar "arquivos" da frase sobre o que ainda não está ligado:

> O que depende de e-mail, Google, inteligência artificial ou Cofre só é guardado quando essa parte estiver ligada, e por enquanto não está.

Nos itens de arquivo (nome e finalidade, conferência do conteúdo e endereço interno), trocar o prazo por:

> No Drive, até a exclusão da conta, o esvaziamento da lixeira ou a limpeza dos itens que completaram trinta dias nela. Fora do Drive, a foto de perfil, a foto do Painel e a capa de projeto ficam até você as trocar ou remover, ou até a exclusão da conta; a capa de um projeto excluído sai depois dos 30 dias em que dá para desfazer. Uma imagem que chegou inteira e não foi aplicada sai, se for capa de projeto, na limpeza diária depois de 24 horas; se for foto de perfil ou do Painel, na próxima troca daquela foto ou na exclusão da conta. O envio que não termina pode ter seus bytes removidos após 24 horas, respeitado o prazo do envio.

## Conferir antes de aprovar

- A meta por dias da semana já existe no app; a versão 2 fala só em "quantas vezes por semana".
- Os prazos das fotos valem com o MS-42 no ar ([ADR 0148](../adr/0148-foto-trocada-e-apagada.md)): sem ele, o texto promete o que o serviço não faz.

## Para quem publicar

- A versão 3 entra em `apps/web/legal/`, e a entrada de armazenamento em `apps/web/servidor/fornecedores.ts` muda junto: o teste dos textos compara as duas listas.
- O prazo dos arquivos em `packages/servidor/inventario.ts` (`RETENCAO_DE_ARQUIVOS`) passa a ser o da lista completa acima. Os textos de `guarda` em `modules/biblioteca/lib/inventario.ts` e `modules/habitos/lib/inventario.ts` mudam no mesmo passo.
- Limite conhecido, fora do texto (MS-55, 31/12): com a busca desligada, as telas não oferecem a escolha de capa de livro, mas o serviço ainda aceita e guarda o número da capa (`works.cover_id`) se um programa o enviar direto. A imagem não é guardada. Já é assim na versão 2, que está no ar. Avisar o responsável antes de publicar a versão 3.
- A busca de capas não liga com esta versão. Quando ligar, será com `BUSCA_DE_CAPAS=ligada` e `OPEN_LIBRARY_CONTATO`. Os dois nomes precisam entrar em `CONFIGURACAO_DO_SERVICO` (`infra/publicacao/alvo.ts`), ou a publicação não os leva ao serviço.
