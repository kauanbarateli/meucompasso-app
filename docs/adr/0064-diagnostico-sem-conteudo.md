# 0064 · Diagnóstico de operação com campos permitidos

**Proposta na OP-02.** O serviço reconstrói cada evento técnico com uma lista fechada de campos e valores. O filtro segue o desenho de `src/core/observabilidade` do Segundo Cérebro. As mensagens, pilhas e entradas da aplicação nunca são incluídas. O arquivo de origem é um identificador fixo do ponto de captura. A versão é a da implantação.

O código do pedido é gerado no serviço e permite localizar o evento durante a guarda. A referência à conta é um UUID aleatório gerado no banco. Depois da resposta, a entrega o lê no papel da própria conta. O destino só recebe o UUID trocado, e o papel de operação não pode acessar a coluna que liga a referência à conta. Excluir a conta apaga a correspondência ativa. Cópias de segurança podem guardar a correspondência até vencerem. Os eventos vencidos saem de consulta aos 30 dias e são removidos na limpeza diária, em até 33 dias.

O armazenamento inicial é um esquema privado no Postgres local. A reserva diária usa o mesmo cálculo de folga dos outros prazos cumpridos pelo serviço. O registro é entregue depois da resposta, numa fila em memória com capacidade fixa, por uma conexão separada com prazo de espera. Se parâmetro de envio estiver desligado ou o destino ficar indisponível, o serviço segue atendendo. Os contadores registram recusas e perdas sem conteúdo.

O papel de execução pode ler e gravar os dados da operação. Sessões do produto não têm acesso ao esquema nem à rota de operação. O comando local usa as mesmas contagens da operação e aceita o código do pedido para localizar o registro.

O quinto erro do servidor nos últimos cinco minutos abre um episódio de alerta. A fila abre outro quando há trabalho vencido há pelo menos uma hora. A sonda externa consulta a rota de disponibilidade, que verifica o banco com prazo curto, e abre o episódio depois de duas falhas consecutivas. Um alerta só sai no início de cada episódio. Uma falha de e-mail é contabilizada. A guarda interna não depende de um serviço contratado.


A sonda espera 60 segundos entre conferências, além da duração de cada pedido. No Neon, uma consulta nesse intervalo mantém o banco ativo com a suspensão padrão após cinco minutos de inatividade; isso pode consumir aproximadamente 720 horas de processamento por mês de 30 dias, multiplicadas pela capacidade em CU usada. O custo monetário depende do plano e da capacidade e não foi medido. Fonte: [Neon, Scale to Zero](https://neon.com/docs/introduction/scale-to-zero), consultada em 26/12/2026.

A cópia de segurança inclui o esquema de diagnóstico: a recuperação atual confere e copia todos os esquemas de dados e não oferece uma exclusão geral equivalente para ele. Embora os registros sejam temporários, mantê-los na cópia preserva o ponto completo sem alterar o mecanismo de restauração. O grupo sem login `app_backup_diagnostico` concede somente uso do esquema e leitura de suas tabelas; o papel de cópia precisa ser associado ao grupo. Os registros podem permanecer em cópias antigas até elas vencerem.
