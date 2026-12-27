# Achados para o final

- COR-OP-02: `packages/servidor/lib/guarda-diagnostica.ts` descarta horário observado posterior ao relógio da gravação; contar perda e tratar a defasagem de um segundo.
- COR-OP-02: `infra/operacao/sonda.ts` não trata rejeição do laço quando a leitura ou gravação do estado falha.
- COR-OP-02: reforçar as contraprovas do `FOR UPDATE` em `packages/servidor/tests/guarda-diagnostica.banco.test.ts` e do teto total de 120 em `packages/servidor/tests/recebimento-diagnostico.test.ts`.
- COR-OP-02: ligar em teste o agendador à conferência da fila parada e à limpeza em `apps/web/servidor/diagnostico.ts`.
