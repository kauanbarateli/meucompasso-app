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
- **Limite:** o desafio por rede ainda precisa ser implementado e comprovado antes de ativar a proteção.
