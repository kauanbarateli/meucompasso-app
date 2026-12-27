# Neon como banco, com Postgres comum

**Confirmada em 25/12/2026 (P13).** O banco é o Neon, no plano gratuito e na região de São Paulo. Isso encerra a comparação entre Supabase, Neon e Firestore pedida nos ADRs 0003 e 0012; a revisão ao chegar a 100 pessoas ativas continua valendo. O código usa só Postgres comum: papéis, políticas por linha e fila são nossos, os testes rodam na mesma versão em contêiner e nenhum módulo chama um recurso exclusivo do Neon.

Em troca, o banco dorme depois de cinco minutos sem uso, e a franquia cobre cerca de 400 horas acordado por mês. Por isso nada consulta o banco em intervalo curto com o produto parado. O Neon também não guarda arquivos em São Paulo, então eles ficam atrás de uma porta própria e o lugar é decidido à parte.
