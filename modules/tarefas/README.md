# `@app/tarefas`

Promete criar, editar, excluir, concluir, reabrir e listar as tarefas de um titular, e mostrar o bloco "Tarefas de hoje" com a criação de tarefa. Editar e excluir ainda não têm tela.

| Porta | Promete |
|---|---|
| `dominio.ts` | o tipo `Tarefa`, o que se recusa, a ordem da lista, o bloco de hoje e as escolhas de prazo |
| `contrato.ts` | campos aceitos por comando e consulta, e os limites |
| `servidor.ts` | `criarTarefa`, `editarTarefa`, `excluirTarefa`, `concluirTarefa`, `reabrirTarefa`; `listaDeTarefas`, `detalheDaTarefa`, `tarefasDeHoje`; exportar e excluir os dados |
| `interface.tsx` | `TarefasDeHoje`, o bloco do Painel, com a janela "Nova tarefa"; `PrimeiraTarefa`, o formulário do primeiro acesso; `ProvedorDeTarefas` e `ContadorDeTarefas`, a leitura e a vontade compartilhadas com o menu; `blocoDeTarefasDeHoje`, o registro com acompanhamento da leitura |

Capacidades: `tarefas.ler` e `tarefas.escrever`.

## Invariantes

- Toda leitura e gravação filtra pelo titular, e o banco repete o filtro por política.
- O identificador vem do cliente e vale dentro do titular.
- Título com texto e até 200 caracteres; descrição até 10 mil; prazo é dia civil.
- A lista vem por prazo, com as sem prazo no fim.
- A criação manda todos os campos: o serviço não completa o que a tela não mostrou.
- A tarefa nasce em aberto. Concluir e reabrir são comandos próprios, com recibo.
- Vale o último clique: enquanto a resposta não chega, a tela mostra a última vontade e a envia depois, se ainda for diferente. Nunca há dois comandos da mesma tarefa no ar. Se o envio falha, a tela volta ao que o serviço tem e diz.
- A resposta das tarefas de hoje é validada pelo contrato antes de alimentar a tela e o contador; formato inválido vira falha de leitura.
- Voltar pelo histórico fecha a janela Nova tarefa; avançar não a reabre. Durante um envio, a janela continua aberta até a resposta.
- O contador do menu usa a mesma leitura e a mesma vontade do bloco; conta as abertas de hoje e as atrasadas, e desaparece em zero ou quando a leitura falha.
- "Hoje" é o dia do fuso da conta, nunca o do computador.
- Com o Painel aberto, o bloco vira o dia à meia-noite da conta. Sem resposta do serviço, vira com o que já tem e avisa que não atualizou.
- "Hoje" e "Amanhã" viram um dia no envio, com o relógio que a casca corrige pelo do serviço. Reenviar não muda o dia, e a confirmação diz o que foi gravado.
- O bloco de hoje traz o que vence hoje e o que venceu antes e segue em aberto, com "Atrasada". A atrasada concluída hoje, no fuso da conta, fica no lugar como "Feita" e pode ser reaberta até o dia virar; concluída em outro dia, não aparece. A contagem de concluídas soma as de hoje e essas.

Ao recarregar, a releitura pode chegar antes de uma conclusão ainda em trânsito; a tela mostra o que o serviço respondeu e atualiza na próxima leitura.
A entrega durável de mudanças entre recargas é parte do MC02-04.

## Recarregar entre salvar e confirmar

- O navegador guarda só o identificador aleatório da tarefa a caminho, no armazém da aba. Nem o texto, nem a conta: nada dela fica no navegador, e o formato antigo, que a trazia, é apagado ao ser lido.
- Quem confere o dono é o serviço. Com outra conta a pergunta responde não encontrado, e nada aparece. Não encontrado não apaga: o envio antigo ainda pode chegar, e é o mesmo identificador que evita a tarefa em dobro. Outra conta que o reutilize cria o registro dela: o identificador vale por conta no banco.
- Ao voltar, a tela pergunta pela tarefa. Se existe, confirma. Se não, o próximo envio usa o mesmo identificador, para o envio atrasado e o novo não virarem duas. O atrasado que chega depois é recusado.
- Sabida a tarefa antiga, pela pergunta ou pela recusa do envio novo, nada escrito é trocado sem aviso: campo vazio ou o mesmo título (sem contar espaços nas pontas) confirmam a antiga, com o prazo que ela tem; outro título mostra "Sua tarefa ‘…’ já foi salva." e o salvar seguinte cria outra, com identificador próprio.
- Salvar antes de a pergunta voltar espera por ela até 5 segundos. Passado isso, reaproveita o identificador: se o envio antigo tinha chegado, o novo é recusado e vale a regra de cima.
- Duplicar a aba copia o armazém. A trava do navegador (Web Locks) é só da aba viva que enviou: a cópia apaga o que herdou.
- Os identificadores somem quando o envio termina, em "Cancelar", em "Fazer depois", nas telas de entrar e de cadastro e na saída.
- Limite: Web Locks pedem contexto seguro (https ou localhost). Sem ele, nada é retomado.

## Banco

A situação da tarefa (`status` e `completed_at`) veio em `infra/banco/migracoes/202612252141_situacao_da_tarefa.sql`: o FN-02 não a tinha, e concluir e reabrir dependem dela. A migração é aditiva, e o banco garante que concluída tem data e em aberto não tem.

Testar: `pnpm vitest run modules/tarefas` (os testes com banco precisam do Docker no ar). A tela se testa pelo roteiro de navegador de `@app/web`.
