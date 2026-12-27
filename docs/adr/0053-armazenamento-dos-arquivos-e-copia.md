# Escolha do armazenamento dos arquivos e da cópia independente

**Estado proposto em 26/12/2026.** A aprovação cabe ao responsável pelo produto. Reconferir preços e condições na semana da decisão.

O [ADR 0023](0023-neon-como-banco.md) mantém o banco no Neon em São Paulo. A cópia cifrada do banco e dos arquivos descrita no [ADR 0032](0032-copia-por-chaves-e-ponto-no-destino.md) fica em um acervo com credenciais próprias de gravação e leitura. A chave de cifra fica fora das contas dos provedores. O Drive usa objetos privados, chaves opacas e URLs de curta duração.

Propomos **Amazon S3 Standard em São Paulo para os arquivos e Cloudflare R2 Standard para o acervo**. Assim, um bloqueio da conta de arquivos preserva os pontos já conferidos no R2. A retomada do atendimento depende de repor os bytes disponíveis em uma origem autorizada. A diferença projetada é de cerca de US$ 0,046/mês, antes de créditos e com saída na franquia. A abertura avançada da conta AWS, indicada para escolher a região, exige forma de pagamento desde o cadastro. O plano gratuito termina em até seis meses ou ao esgotar os créditos. [Conta para 100 pessoas](../operacao/op-06-armazenamento.md#conta-mensal-para-100-pessoas) · [Abertura avançada](https://docs.aws.amazon.com/accounts/latest/reference/getting-started.html) · [Free Tier AWS](https://aws.amazon.com/free/free-tier-faqs/)

A segunda opção é **R2 Standard para arquivos e acervo, com aceite explícito do risco comum**. A projeção soma 7,04 GB-mês na mesma conta, dentro dos 10 GB-mês incluídos. Buckets e credenciais próprios reduzem o alcance operacional. Contas distintas reduzem o alcance de um bloqueio de conta. Uma indisponibilidade da Cloudflare ainda pode atingir os dois. [Preços R2](https://developers.cloudflare.com/r2/pricing/)

Antes de aprovar, confirme envio direto condicional, leitura por endereço de 60 s, recusa de endereço vencido, cabeçalhos de segurança, CORS, remoção com acesso separado e nome acentuado. Meça envio e leitura de São Paulo. Valide também a listagem, a retenção e a restauração no destino real com PR-05 e OP-11. O ensaio local do OP-06 cobre retomada e reposição a partir de um segundo armazenamento simulado.

## Exclusões, guarda e expurgo

O acervo guarda o banco, os arquivos e as duas cabeceiras cifradas. A lista de exclusões é publicada em toda rodada com exclusões novas, mesmo sem ponto novo. O registro de exclusões tem duas cópias cifradas, independentes dos índices de pontos. A restauração abre a lista mais recente do acervo e a confere de novo antes de liberar o serviço. A corrupção de um índice permite recorrer ao anterior com aviso. Se a testemunha indicar que o índice mais novo sumiu, o operador precisa aceitar explicitamente essa volta. No cenário de uma rodada a cada 30 minutos, uma exclusão feita depois da última rodada confirmada pode faltar na cópia independente por até **30 minutos em operação normal**. Interrupções podem alongar essa janela. OP-11 precisa registrar as exclusões no momento em que forem efetivadas, acompanhar a idade da mudança pendente e aplicar os limites de alerta e proteção.

**Guarda proposta, a confirmar pelo responsável.** Uma cópia por dia durante sete dias e uma por semana até completar 30 dias, conforme LG-02. Ao fim do prazo, o dado excluído deve estar expurgado dos arquivos e das cópias sob responsabilidade do serviço. O expurgo precisa abranger versões, partes, pontos, índices, registros de exclusão e cópias de trabalho. O acervo conserva um marcador pelo tempo em que existir um ponto que ele precise proteger. O OP-11 precisa consolidar pontos que ainda dependam de uma base antiga, expurgar todas as partes alcançadas pelo prazo e provar que os pontos mantidos continuam montando. Regras em segundo plano são assíncronas, então a rotina tem de programar a limpeza com folga e confirmar a remoção efetiva dentro do prazo. [Expiração no R2](https://developers.cloudflare.com/r2/buckets/object-lifecycles/) · [Expiração no S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/lifecycle-expire-general-considerations.html)

**Limites propostos para confirmação com o responsável.** Antes de expurgar, compare o relógio da máquina com o horário carimbado pelo armazenamento ao gravar a testemunha. Um desvio superior a **5 minutos** cancela a limpeza, gera aviso e conta como pendência. Se o último ponto íntegro tiver mais de **48 horas**, ou se o plano retirar a última cópia íntegra, a limpeza exige que uma completa nova seja publicada, conferida e aberta. Sem essa completa, a guarda permanece e a limpeza registra a pendência.

Cada base guarda o número da última exclusão conhecida na captura. Os trechos herdam esse número. A limpeza esquece apenas o prefixo que todas as bases retidas já conheciam e preserva a numeração ao refazer o preparo. Publica primeiro as referências reduzidas. A volta informa a contagem e recusa se a lista perder uma exclusão conhecida. Uma exclusão reaplicada sem efeito, porque o registro já está ausente, tem contagem própria.

Um ponto com o banco inteiro participa da guarda mesmo com arquivos sem bytes. O manifesto e os avisos indicam as faltas. A limpeza diária confere o resumo do índice e seu comprovante. Abre um ponto inteiro ao menos uma vez por semana e sempre que precisar substituir o último ponto aberto. Uma pendência informa o motivo e a idade e se torna urgente a partir de três dias.

### Tráfego da conferência de guarda

O ensaio `foco-copia` em `94fc3def` passou em 31 de 31 testes. A medição no simulador contou os bytes lidos do acervo de um ponto com um arquivo sintético de 2,5 MB.

| Conferência | Total lido (bytes) | Partes de dados lidas (bytes) |
|---|---:|---:|
| Primeira | 2.508.224 | 2.501.636 |
| Diária sem mudança | 4.556 | 0 |
| Semanal | 2.511.035 | 2.501.637 |

A diária sem mudança leu apenas metadados. A semanal releu o ponto inteiro.

Para 100 pessoas em 30 dias, a projeção considera até cinco leituras completas de 1,4 GB, com 400 MB de banco e 1 GB de arquivos por ponto, e 25 conferências de metadados de até 288 KiB. São cerca de **7,01 GB/mês** de saída para a guarda. Somados aos **10,07 GB/mês** das rodadas e do rodízio, a projeção total é de **17,08 GB/mês** de saída do acervo. O tráfego no provedor e as aberturas extraordinárias ficam por medir no OP-11. [Premissas da projeção](../operacao/op-06-armazenamento.md#conta-mensal-para-100-pessoas)

## Credencial da cópia

Conferir com conta real e objeto sintético antes de publicar. A credencial da rotina copia, lista e lê para conferir. A credencial de restauração só lê. A credencial da rotina deve falhar ao apagar ou alterar uma versão protegida. A limpeza por prazo usa outra identidade ou o ciclo de vida do serviço.

- **R2.** Escopo de objetos limitado ao bucket da cópia e sem permissão administrativa. A escrita de objetos também permite pedir exclusão. Use *Bucket Locks* em prefixos de guarda controlados pela administração para impedir sobrescrita e exclusão. Preserve a trava das partes compartilhadas até vencer o último ponto retido que as usa. Uma trava de 30 dias só pela idade do objeto não basta quando um ponto novo reaproveita a parte. A rotina de cópia não altera as regras. Uma identidade separada libera prefixos comprovadamente vencidos para expurgo ou para o ciclo de vida. [Tokens R2](https://developers.cloudflare.com/r2/api/tokens/) · [Permissões de escrita](https://developers.cloudflare.com/r2/api/s3/temporary-credentials/) · [Bucket Locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/)
- **S3.** Habilite versionamento e *Object Lock* com prazo definido, em modo Compliance. Dê à identidade da cópia apenas as ações de leitura, listagem e criação de objetos no acervo. Negue as ações de apagar versões, colocar marcadores de exclusão ou alterar a retenção. A administração dimensiona a trava até o último ponto que referencia cada versão. Para o expurgo, trate também as versões não correntes. [Configuração do Object Lock](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock-configure.html) · [Expiração de versões](https://docs.aws.amazon.com/AmazonS3/latest/userguide/lifecycle-expire-general-considerations.html)
- **Neon Object Storage.** `storage:write` também permite excluir. A documentação informa proteção limitada para Object Lock e regras de expiração armazenadas sem execução. Por isso, não atende hoje ao requisito de acervo imutável, além de compartilhar o fornecedor do banco. [Credenciais Neon](https://neon.com/docs/storage/authentication) · [Compatibilidade S3](https://neon.com/docs/storage/s3-compatibility)

A decisão documenta fornecedor, região e limites verificados. A política de privacidade registra o país escolhido quando aplicável. A troca posterior inclui copiar, conferir e reconciliar os objetos antes de alterar a origem de serviço.

[Comparação, custos da troca e instruções de ensaio](../operacao/op-06-armazenamento.md)
