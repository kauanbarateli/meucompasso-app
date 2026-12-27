# Interruptor por módulo e por conector

Confirmado em 27/12/2026 para o banco local. Não foi exercitado num ambiente publicado.

## Decisão

Quem opera desliga um módulo ou um conector gravando uma linha no banco, sem publicar. O serviço lê pela porta `packages/servidor/interruptores.ts`.

- **Registro que só cresce,** em `operation_switches.changes`. O estado de um alvo é a linha mais nova dele, e as anteriores são o registro de quem, quando e por quê. Ninguém altera nem apaga. Não há tabela de estado separada para divergir do registro.
- **Papel próprio.** Só `app_operator` acrescenta linha, e não escreve as colunas que dizem quem o banco viu e quando. O serviço e a fila só leem. O papel das pessoas nem enxerga o esquema.
- **Leitura guardada por 10 segundos** em cada processo. É o atraso do efeito, e evita uma consulta por pedido. Se a leitura falha, vale a última; sem nenhuma, o pedido é recusado.
- **No caminho comum.** Comandos e consultas recusam antes de ler a entrada e de gravar, com o código `modulo_desligado` e sem recibo: a fila do aparelho guarda e tenta depois. Arquivos e Timbro fazem a mesma conferência. Vale também para o módulo que um comando muda por tabela: converter uma captura em tarefa, com Tarefas desligada, não grava nada. A fila de trabalhos devolve, na própria tomada, o que é de módulo desligado, e o que já estava em curso volta antes de gravar, sempre sem gastar tentativa. Ela só lê os interruptores quando a tomada traz trabalho: com a fila vazia, a visita do agendador não consulta nada a mais.
- **Conector,** na porta por onde a credencial sai, antes de qualquer chamada, e na abertura de autorização.
- **Alerta.** A previsão vencida sai pela porta `EnviarAlerta` do diagnóstico ([ADR 0064](0064-diagnostico-sem-conteudo.md)), sem dizer o alvo. Ainda não há destino configurado. Se o envio falhar três vezes, não é refeito: o registro já foi marcado.
- **Código próprio,** diferente de `modulo_desativado`, que é a escolha da pessoa em Ajustes e cancela o trabalho. O interruptor nunca cancela nem apaga.
- **Conta e cópia dos dados nunca são desligadas:** o módulo declara `nuncaDesliga`, o comando recusa e o banco tem a mesma regra.
- **O aviso não diz o motivo.** Mostra a área e a previsão. O motivo sai de uma lista, e a anotação fica com a operação.

## O que se perde

- O interruptor mora no banco: com o banco fora, não dá para virar, e a página de situação diz que não sabe.
- Até 10 segundos, um processo ainda atende o que foi desligado. Um trabalho que já passou da conferência termina.
- A cópia para o aparelho não passa pelo interruptor, em nenhum tipo: desligar um módulo não para a cópia dos registros dele. Tirar o tipo da cópia poderia fazer o aparelho apagar o que já tem. **Confirmado em 27/12/2026: fica assim.** Barrar a cópia numa suspeita de vazamento seria outro trabalho.
- O que o Assistente, os Avisos e a Captura leem de outro módulo não é barrado pelo desligamento desse módulo.
- A previsão vencida vai ao registro do serviço uma vez, quando a fila toma trabalho ou na limpeza diária: com o serviço parado, pode levar até um dia. 
