# Origem de rede e limites de abuso

**Em construção.** A decisão de origem vale para a proteção do cadastro, da entrada e da recuperação. A proteção só é considerada entregue quando seus caminhos e testes estiverem ligados.

## Fronteira de rede

Um único ponto da web lê o cabeçalho configurado por `CABECALHO_DE_REDE`. Sem configuração, sem valor, com valor inválido ou com mais de um endereço, a origem é desconhecida. Nenhum outro cabeçalho de rede é usado como alternativa. Fora do endereço local, o cadastro só abre quando o cabeçalho foi configurado, além das exigências de abertura e dos textos legais.

A hospedagem prevista sobrescreve `x-forwarded-for` vindo de fora, desde que seja a primeira fronteira de rede. Essa propriedade precisa ser conferida na publicação, enviando um valor forjado; a verificação pertence ao OP-01. Outra hospedagem precisa garantir a mesma fronteira antes de configurar um cabeçalho. O nome configurado, sozinho, não prova que a infraestrutura o protege.

IPv6 é contado pelo prefixo /64. O identificador guardado é um HMAC com rótulo específico e chave diária, nunca o endereço. A chave do dia anterior não permanece guardada nem deve ser recuperável a partir de uma chave mestre permanente. A cada gravação, remove-se um lote limitado de linhas vencidas do mesmo grupo; a limpeza diária remove o resto, até 24 horas após o fim da janela. Linhas vencidas não são lidas nem entram na contagem. A chave diária é aleatória e compartilhada entre instâncias pelo banco. A gravação de outro dia e a limpeza removem chaves antigas depois da janela mais longa, de uma hora. A contagem que cruza a meia-noite recomeça com a chave nova, conforme a decisão. A estrutura da tabela entra no esquema da cópia, mas as linhas não entram na cópia completa nem nos trechos. O WAL pode conservar a chave pelo próprio prazo de retenção: não se promete apagamento instantâneo do registro interno. Quando a origem é desconhecida, aplicam-se o limite por conta e um limite geral que pede desafio, sem bloqueio permanente.

- **Ameaça:** um cliente escolhe o próprio cabeçalho para escapar dos limites, ou um endereço persistido identifica a rede de uma pessoa.
- **Motivo:** uma fronteira configurada, prefixos IPv6 e HMACs de vida curta permitem contar tentativas sem guardar o endereço bruto. Uma chave mestre permanente com a data como rótulo não apaga a possibilidade de recriar as chaves anteriores.
- **Limite:** a proteção contra falsificação depende do proxy real. Redes compartilhadas dividem o limite, e o HMAC ainda correlaciona pedidos durante a janela. O comportamento publicado da hospedagem não foi medido.

## Limites decididos

Na mesma rede, dez cadastros por hora passam sem desafio; a partir do próximo, é necessário resolver o desafio. Dez senhas erradas em quinze minutos levam a uma espera de quinze minutos, sem prorrogação indefinida por pedidos recusados. A origem desconhecida usa o limite geral e o desafio. O serviço externo do desafio fica atrás de uma porta e tem simulador. Os valores são configuráveis sem publicação de código.


### Tentativas de senha e recuperação

Não se cria cookie de aparelho conhecido: ele deixaria no navegador, depois da saída, uma marca ligada à conta, para um ganho pequeno. Uma identificação de aparelho declarada pelo cliente não comprova que ele é conhecido.

As tentativas de senha são contadas por conta e rede. Erros vindos de outra rede não atrasam a entrada da pessoa dona. A soma de todas as redes, acima do teto por conta, exige desafio na entrada e nunca bloqueia a conta. Quem já tem sessão ou acesso válido é contado pela respectiva credencial. A recuperação de senha continua sempre disponível.

- **Ameaça:** tentativas distribuídas contra uma conta e pedidos de outra rede usados para atrasar a pessoa dona; uma marca persistente também pode ligar o navegador à conta após a saída.
- **Motivo:** separar conta e rede limita o efeito de erros externos; o desafio trata a soma das redes sem trancar a conta. A credencial válida tem contagem própria.
- **Limite:** redes compartilhadas dividem sua contagem; a origem desconhecida depende do limite geral e do desafio. O desafio e os limites ainda precisam ser implementados e comprovados antes da ativação.


### Limite da recuperação

O correio (OP-03) é o único responsável pelo limite de envio por endereço: cinco por hora e, depois do teto diário, os envios de recuperação são espaçados, sem calar a recuperação. MC03-04 não mantém contador de recuperação por endereço. Acima do teto por origem de rede, a recuperação pede desafio e comunica isso na tela, sem revelar se o endereço tem conta. Nenhum pedido é descartado em silêncio por limite de abuso. Os limites de rede usam o relógio do banco; as provas avançam as linhas no banco, sem simular o relógio do processo.

- **Ameaça:** uma pessoa gasta o limite de outra e impede a recuperação; uma resposta diferente revela a existência de conta.
- **Motivo:** uma única política de entrega preserva os avisos e a recuperação, enquanto a proteção por rede pede desafio visível e independente da conta.
- **Limite:** o desafio por rede usa um simulador e precisa de proteção efetiva e provas antes da ativação.

O desafio simulado apresenta uma pergunta textual, legível também por tecnologia assistiva. Sua prova tem finalidade e rede vinculadas, prazo curto e uso único registrado no banco. A resposta do simulador é pública: ele serve para construir e testar o fluxo, e não constitui proteção para produção. Os limites seguem desligados até haver uma proteção efetiva, as medições e a revisão aprovadas.

As reservas e recusas de senha também ficam fora dos dados da cópia, pois o resumo da conta usa uma chave duradoura e não deve sobreviver ao prazo da contagem em restaurações. A estrutura volta vazia.

A reserva é gravada antes da conferência da senha, inclusive em concorrência. Uma falha de infraestrutura não vira senha incorreta; uma reserva abandonada vence com a janela. A décima falha fixa quinze minutos de espera por conta e rede, e recusas posteriores não aumentam esse prazo. A origem desconhecida não usa bloqueio por rede: conta por conta e pelo teto geral, que pede desafio. A confirmação por código curto tem contagem própria por conta, independente do reenvio; o link continua utilizável. Trocas autenticadas concluídas têm outra contagem por conta para conter avisos repetidos, sem impedir a recuperação.

### Entradas corretas na janela

A medição no GitHub, em `cdf976d4`, terminou em três segundos: 25 entradas corretas sequenciais passaram, sem bloqueio. Em uma rajada controlada de 20 entradas simultâneas, 10 foram admitidas e 10 aguardaram; a tentativa seguinte retornou 200 depois que as primeiras terminaram. A possível espera começa na 11ª entrada concorrente, abaixo de 20 em uma hora. O responsável considerou esse resultado aceitável. As reservas corretas permanecem guardadas até vencer, mas deixam de contar como falhas depois de concluídas.

### Teto global de cadastro

Com os limites ativos, `TETO_CADASTROS_24H` configura um teto global de contas novas em janela móvel de 24 horas; zero, o padrão, desliga o teto. A vaga é reservada antes de criar conta ou separar endereço em disputa, inclusive em concorrência. Um cadastro já existente pode ser retomado sem criar outra conta. O aceite de acesso ainda sem conta também respeita o teto e a pausa. Uma reserva cujo resultado ficou incerto conta por 24 horas e 30 segundos, para cobrir o prazo máximo da operação; só falhas conhecidas a liberam. Um resumo da conta evita contar duas vezes a mesma criação. A limpeza remove a linha até 24 horas depois do prazo; as linhas ficam fora das cópias, e o teto recomeça após uma restauração.

- **Ameaça:** criação massiva de contas, inclusive por pedidos simultâneos e pelos caminhos de retomada.
- **Motivo:** a reserva anterior à alteração impede ultrapassar o teto e não separa um endereço quando não há vaga.
- **Limite:** reservas abandonadas podem ocupar vagas até vencer; retomar conta existente permanece disponível. O teto depende do relógio do banco e é desligado por padrão.

### Cotas e transcrições

As transcrições recebidas do Timbro participam da mesma cota diária de gravações e da cota de bytes dos arquivos de contas novas. O recebimento usa a trava comum da conta; uma repetição com o mesmo recibo não conta de novo, e uma revisão substitui os bytes anteriores. A montagem reúne as medidas do módulo de reuniões às cotas da infraestrutura.

- **Ameaça:** um cliente autorizado contorna a cota usando a porta de transcrições.
- **Motivo:** contar entregas e bytes sob a mesma trava impede que pedidos simultâneos ultrapassem o teto.
- **Limite:** a cota de gravações usa o dia UTC e a de bytes conta também arquivos em reserva; a disponibilidade do limite depende do banco.
