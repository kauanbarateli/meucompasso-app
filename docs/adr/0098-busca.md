# Busca

**Proposta.** A pessoa acha tarefas, notas, projetos e as obras da Biblioteca num lugar só e abre o original.

## Módulo novo

`busca` reúne o que os módulos declaram e não conhece nenhum deles. **Relação nova:** um módulo de servidor declara `busca`, com as fontes (tipo, grupo, destino, acesso, ler e listar) e as origens (de onde é o registro de outro). Projetos declara uma origem que vale para qualquer tipo, porque guarda só o identificador do que foi posto ou [ligado](0099-vinculos-do-projeto-com-outros-registros.md): o projeto aparece depois do caderno ou do tipo da obra. `criarBuscaNoServidor` é montado com os módulos já declarados. Nenhum módulo passa a importar outro.

## O índice aponta, a fonte decide

- O índice guarda, por registro, as palavras sem acento nem maiúscula, com o titular na chave e a política por linha.
- A consulta acha candidatos no índice e relê cada um na fonte, pelo titular e com o acesso do pedido; depois compara de novo com o texto de agora. Índice atrasado ou adulterado deixa de achar, e não mostra o que saiu.
- É derivado: fica fora do arquivo dos dados e se refaz. A publicação grava um trabalho por conta, que apaga o que estava guardado e se divide em páginas de 200 (20 para notas). Um trabalho anda pela lista, só com identificadores, e outro escreve cada página: a que falhar de vez não para as seguintes, e a resposta diz que a busca está incompleta até a próxima reconstrução.
- A restauração de uma cópia apaga registro sem comando, e as palavras dele ficariam: ao fim da reaplicação das exclusões ela grava o mesmo trabalho. `pnpm busca:refazer` faz o pedido à mão.
- Quem o atualiza é o mesmo acompanhamento que alimenta os Avisos (`acompanha` e `trabalho` do módulo): o comando grava o trabalho na própria transação, sem conhecer a busca. Isso passou a valer também para o que o comando muda por efeito, como as notas de um caderno excluído.

**Sem extensão no Postgres.** Sob política por linha, o operador de texto completo não usa índice, porque não é `leakproof`. As palavras ficam numa coluna e a comparação é `LIKE` pelo começo de cada uma, depois de filtrar por titular e tipo. O tempo com 10 mil tarefas e mil notas **não foi medido**: o medidor é `pnpm medir:busca`.

## O que fica de fora

Tarefas trazidas do ClickUp não entram: ele tem a própria busca (MC12-02). A nota com duas versões aparece uma vez, pelo texto que está nela: o texto à espera de escolha não entra no índice. A nota arquivada aparece como arquivada, como o projeto.

## O texto digitado

Vai no corpo de um `POST`, porque o endereço fica em registro de acesso. A API ganhou a marca `entradaNoCorpo` numa consulta: cada consulta tem um só método, e o outro responde como o que não existe. Na web, o pedido exige a própria origem. O texto não entra em diagnóstico, endereço, histórico nem armazenamento.

## Outras decisões

- **O Cofre é recusado no registro**, na montagem: nem ele se declara, nem outro declara um registro dele. Valores de Finanças também não têm fonte.
- **Só o aplicativo alcança** as operações da busca: cliente de fora não as vê.
- **Módulo desativado** ([ADR 0095](0095-ocultar-atalho-e-desativar-modulo.md)) aparece pelo nome, sem conteúdo nem contagem, e não é consultado.
- **Resposta de um texto anterior não se abre.** Trocado o texto, os resultados saem até chegar a resposta dele; Enter apertado antes espera por ela.
- **Acessados recentemente**: os dez últimos abertos, só tipo, identificador e hora, no serviço. Somem com o registro e a conta, entram no inventário e na cópia dos dados.
- **No Mac sem internet**, a busca olha só a cópia local (tarefas e notas), diz isso, nomeia o que ficou de fora (projetos e Biblioteca) e não registra o que foi aberto. A cada leitura das áreas que o serviço responde, o app guarda na cópia cifrada as desativadas; reaberto sem internet, a busca as respeita, e se não conseguir ler a lista não mostra nada.

## Limites

- Projetos e Biblioteca não estão na cópia do Mac.
- Arquivos e falas de reunião entram conforme o ADR 0130. Busca por sentido fica fora.
- A busca compara o começo das palavras: não acha o meio nem tolera erro de digitação.
