# Decisões

Uma decisão por arquivo. A numeração de 0001 a 0012 vem da versão 06 do planejamento, e de 0013 em diante, da versão 07. Cada arquivo diz se está confirmado, proposto ou em hipótese.

O 0003 não veio: a comparação entre bancos que ele pedia foi encerrada pelo [0023](0023-neon-como-banco.md). A revisão aos 100 ativos, do [0012](0012-escala.md), continua valendo.

A tabela de portas do [AGENTS.md](../../AGENTS.md) completa a da arquitetura em dois pontos. `packages/base` entra nas cinco portas: telas e e-mails pegam o nome do produto por uma função dela, os tipos de data vivem lá e ela é pura e conferida por máquina. Porta de módulo não importa `contracts/` nem `produto.json`: `contracts/` é o que o Swift também lê, e quem o usa são `packages/servidor`, `packages/sync` e os testes.

O [0028](0028-reprocessar-imagens-com-sharp.md) registra o reprocessamento de imagens e a exceção de licença.
