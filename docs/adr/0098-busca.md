# Busca

**Proposta.** A pessoa acha tarefas, notas, projetos e as obras da Biblioteca num lugar só e abre o original.

## Módulo novo

`busca` reúne o que os módulos declaram e não conhece nenhum deles. **Relação nova:** um módulo de servidor declara `busca`, com as fontes (tipo, grupo, destino, acesso, ler e listar) e as origens (de onde é o registro de outro). Projetos declara uma origem que vale para qualquer tipo, porque guarda só o identificador do que foi posto ou [ligado](0099-vinculos-do-projeto-com-outros-registros.md): o projeto aparece depois do caderno ou do tipo da obra. `criarBuscaNoServidor` é montado com os módulos já declarados. Nenhum módulo passa a importar outro.

## O índice aponta, a fonte decide

- O índice guarda, por registro, as palavras sem acento nem maiúscula, com o titular na chave e a política por linha.
- A consulta acha candidatos no índice e relê cada um na fonte, pelo titular e com o acesso do pedido; depois compara de novo com o texto de agora. Índice atrasado ou adulterado deixa de achar, e não mostra o que saiu.
- É derivado: fica fora do arquivo dos dados e se refaz. A publicação grava um trabalho por conta, que se divide em páginas de 200.
- Quem o atualiza é o mesmo acompanhamento que alimenta os Avisos (`acompanha` e `trabalho` do módulo): o comando grava o trabalho na própria transação, sem conhecer a busca. Isso passou a valer também para o que o comando muda por efeito, como as notas de um caderno excluído.

**Sem extensão no Postgres.** Sob política por linha, o operador de texto completo não usa índice, porque não é `leakproof`. As palavras ficam numa coluna e a comparação é `LIKE` pelo começo de cada uma, depois de filtrar por titular e tipo. O tempo com 10 mil tarefas e mil notas **não foi medido**: o medidor é `pnpm medir:busca`.

## O que vem de outro serviço

A tarefa trazida do ClickUp aparece junto das outras, como na lista. Ela não entra no índice: chega por um trabalho em segundo plano, muda e some com a conexão, e guardar as palavras dela pediria um segundo acompanhamento. A fonte de tarefas declara `deFora`, lido inteiro a cada busca pela mesma porta de origem da lista (nenhuma relação nova: Tarefas continua sem conhecer o ClickUp). Custo: cada busca relê todas; **o tempo não foi medido** com muitas tarefas trazidas.

A nota com duas versões aparece uma vez, pelo texto que está nela: o texto à espera de escolha não entra no índice.

## O texto digitado

Vai no corpo de um `POST`, porque o endereço fica em registro de acesso. A API ganhou a marca `entradaNoCorpo` numa consulta: cada consulta tem um só método, e o outro responde como o que não existe. Na web, o pedido exige a própria origem. O texto não entra em diagnóstico, endereço, histórico nem armazenamento.

## Outras decisões

- **O Cofre é recusado no registro**, na montagem: nem ele se declara, nem outro declara um registro dele. Valores de Finanças também não têm fonte.
- **Só o aplicativo alcança** as operações da busca: cliente de fora não as vê.
- **Módulo desativado** ([ADR 0095](0095-ocultar-atalho-e-desativar-modulo.md)) aparece pelo nome, sem conteúdo nem contagem, e não é consultado.
- **Acessados recentemente**: os dez últimos abertos, só tipo, identificador e hora, no serviço. Somem com o registro e a conta, entram no inventário e na cópia dos dados.
- **No Mac sem internet**, a busca olha só a cópia local (tarefas e notas), diz isso e não registra o que foi aberto. A cada leitura das áreas que o serviço responde, o app guarda na cópia cifrada as desativadas; reaberto sem internet, a busca as respeita, e se não conseguir ler a lista não mostra nada.

## Limites

- Projetos, Biblioteca e tarefas do ClickUp não estão na cópia do Mac.
- Arquivos, reuniões e busca por sentido ficam fora (MC23-02).
- A busca compara o começo das palavras: não acha o meio nem tolera erro de digitação.
