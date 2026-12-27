# Exercício de restauração de banco e arquivos juntos

**Proposta.** A restauração se prova por um exercício inteiro, em um comando: `node infra/recuperacao/exercicio.ts --alvo recuperacao-ensaio`. Ele completa o ensaio do [ADR 0032](0032-copia-por-chaves-e-ponto-no-destino.md) com o que só aparece depois de a base voltar: a conta excluída, a fila de trabalhos, as pessoas entrando e o que o Mac ainda não tinha enviado.

**Ameaça.** Uma cópia que nunca foi restaurada por inteiro pode trazer de volta uma conta excluída ([ADR 0070](0070-suspensao-e-exclusao-da-conta.md)), repetir e-mail ou escrita em outro serviço, perder arquivo que o banco cita, ou apagar no Mac o que a pessoa fez sem rede.

**Dois cenários, sempre os dois.** No erro de operação, o serviço segue de pé, um comando apaga em massa, a rotina copia o engano e a volta escolhe o ponto anterior pelo número. Na perda total, o banco principal e o armazenamento somem e sobra o acervo.

**O que precisa bater para aprovar.** O ponto tem no máximo 60 minutos. A conta excluída depois da cópia não volta, nem em linha nem em arquivo. Cada versão pronta da lista do ponto está no armazenamento com o mesmo resumo. A época do diário é nova. Nenhum e-mail fica para sair. A ação externa já confirmada volta a pedir confirmação, sem chamar o provedor. A sessão anterior não vale, o aparelho revogado continua revogado e a pessoa entra de novo com a senha. O Mac reenvia o que esperava na fila, cada comando uma vez, e refaz a cópia a partir da base restaurada.

**Módulo novo entra sozinho.** A conferência percorre o inventário de cada módulo registrado e compara as linhas de uma conta antes e depois. Tabela sem linha no ponto reprova, para módulo novo não passar vazio. Ficam fora da comparação `external_operations` e `notices`, que a restauração muda de propósito e que têm conferência própria, e as linhas que só existem com um processo no meio do caminho, deixadas na conta que será excluída.

**Quando repetir.** A cada 90 dias, antes de abrir ao público e depois de mudança na cópia ou na restauração. O relatório traz a data até a qual vale. Os 90 dias são escolha desta proposta, sem medida por trás.

**Limites.** O dado é sintético e tudo roda em contêiner local. O Mac do exercício é o motor de sincronização do aplicativo com a sessão da conta, não o aplicativo instalado com a autorização do aparelho. O cronômetro conta só o tempo de máquina: decidir, achar a chave e trocar endereços fica de fora. A revogação de aparelho ainda não é anotada fora do banco pelo serviço, e o exercício anota no lugar dele. A rotina, o destino e o armazenamento reais dependem de OP-06 e OP-11, então o exercício no ambiente de ensaio de verdade ainda não foi feito.
