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
