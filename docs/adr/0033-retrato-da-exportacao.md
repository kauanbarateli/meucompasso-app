# Retrato por tipo de registro na exportação

**Confirmada.** A contagem e todas as páginas de um tipo de registro da exportação usam a mesma transação PostgreSQL em `REPEATABLE READ READ ONLY`. A aplicação assume `app_person`, define o titular e aplica os mesmos limites de operação do caminho comum. O pacote registra a hora do retrato junto de cada tipo. Tipos diferentes podem retratar instantes diferentes.

- **Ameaça:** uma edição durante a montagem pode criar linhas ausentes, repetidas ou contraditórias com a contagem. Uma consulta mal filtrada pode alcançar outra conta sem as políticas por linha.
- **Motivo:** um retrato por tipo conserva as linhas ao longo das páginas, sem travar quem edita. O módulo continua responsável pela projeção e a política por linha do banco protege o titular. A transação recusa gravações.
- **Limite:** uma interrupção descarta as páginas incompletas e reinicia o tipo em outro retrato. Os tipos concluídos conservam o próprio instante. A exportação legada exige materializar os registros do módulo inteiro até ele declarar as partes.
