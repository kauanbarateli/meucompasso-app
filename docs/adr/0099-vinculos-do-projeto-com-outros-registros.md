# Vínculos do projeto com outros registros

27/12/2026. Escrito com o ticket MC08-03; as provas ainda não rodaram.

## Decisão

- **Vínculo é ligação.** `project_links` guarda o projeto, o tipo e o identificador. Título, situação e endereço são lidos da fonte a cada vez; nenhum fica copiado.
- **Cada módulo declara o que pode ser ligado** (`vinculaveis`, do tipo `TipoVinculavel`, no contrato de módulo de `packages/servidor`). Projetos recebe o registro inteiro e não importa nenhum deles, e nenhum importa Projetos. Um tipo novo entra no módulo dele, sem mudar Projetos.
- **O Cofre é recusado** na reunião dos tipos, que o registro do produto chama ao montar: pelo nome do módulo e pelo prefixo do tipo.
- **Hoje:** nota, compromisso próprio, arquivo do Drive, livro e reunião. Tarefa continua em `project_tasks` (ADR 0060). Reserva de tempo não entra: é da tarefa. A reunião lê o nome pelo que o Drive oferece (`listarTranscricoesDoDrive`, `lerTranscricoesDoDrive`).
- **Um registro pode estar em vários projetos;** cada par aparece uma vez, por índice único. Repetir responde `ja_vinculado`.
- **De outra conta e inexistente respondem igual** (`registro_indisponivel`).
- **Indisponível não tem nome.** A fonte diz `excluido` ou `sem_acesso`; o que ela não devolve foi apagado de vez e conta como excluído. Tipo que o titular não alcança conta como sem acesso.
- **Desligar não toca o original** e se desfaz por 30 dias.
- **Na tela, o outro lado entra por encaixe** que a casca preenche: topo da nota, janela do compromisso, livro aberto, menu do arquivo e leitura da transcrição.

## O que se perde

- Sem internet, o app do Mac lê projetos e vínculos pela cópia (ADR 0081), com a mesma montagem do serviço. Só o título de um tipo que a cópia traz aparece, hoje o das notas; os outros ficam como `sem_internet` até a conexão voltar. A composição do app entrega a Projetos o leitor de cada tipo, e Projetos continua sem conhecer nenhum. A escrita sem internet usa a fila e as regras de conflito do Quadro (ADR 0077).
- A página pede os itens de todos os tipos numa leitura; cada tipo mostra 20 e abre até 500.
