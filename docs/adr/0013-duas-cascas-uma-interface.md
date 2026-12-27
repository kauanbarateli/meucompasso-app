# Duas cascas para a mesma interface

**Confirmada em 25/12/2026.** O navegador usa Next.js e o app de Mac embute um pacote local das mesmas telas, porque o Mac precisa abrir sem internet e os recursos de servidor do Next.js não funcionam nele. As telas não importam Next.js e recebem dados e navegação por duas portas, cada uma com um adaptador por casca. Preferimos manter o Next.js na web a ter uma forma única de carregar dados; o custo aceito é testar cada cenário nas duas cascas.
