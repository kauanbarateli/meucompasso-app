# 0084 · Consumo e cotas da operação

**Proposta em construção na OP-08.** Os limites de fornecedores ficam em `infra/operacao/cotas.json`, com unidade, período, escopo, fonte oficial e data da consulta. Não há contratação nem troca de plano. Armazenamento de arquivos e e-mail só entram quando houver fornecedor e franquia escolhidos; seus valores ainda não foram medidos.

A leitura de 27/12/2026 distingue a franquia Neon de 100 CU-h por ciclo de horas de banco acordado: a capacidade varia com a carga. A referência de 0,25 CU corresponderia a 400 horas se não houvesse variação; não é uma medição nem uma garantia de capacidade. A sonda de OP-02 confere somente a página e não acorda o banco. O tempo acordado depende das visitas e consultas reais; uma leitura sob demanda do relatório pode acordá-lo uma vez. Fontes: [planos Neon](https://neon.com/docs/introduction/plans), [repouso](https://neon.com/docs/guides/scale-to-zero-guide) e [preços Neon](https://neon.com/pricing), consultados em 27/12/2026.

Os limites da Vercel Hobby se aplicam à equipe e incluem CPU ativa, memória provisionada, chamadas e transferência; tempo de espera de rede não é CPU ativa. A escolha do plano também depende da restrição a uso pessoal ou não comercial. Fontes: [plano Hobby](https://vercel.com/docs/plans/hobby), [medição das funções](https://vercel.com/docs/functions/usage-and-pricing) e [termos](https://vercel.com/legal/terms), consultados em 27/12/2026.

O relatório distingue medição do fornecedor, estimativa local e dado não medido; a contagem acompanha as transações existentes, e o relatório solicitado pode consultar e acordar o banco uma vez. Contagens por conta serão agregadas, sem títulos, nomes ou endereços, usando a referência opaca já criada para diagnóstico. Esta decisão acrescenta uma agregação por referência para consumo; os registros individuais de uso normal de OP-02 continuam sem referência. A exclusão da conta apaga a correspondência ativa. A contagem por referência usa a transação da pessoa; o relatório a lê sob demanda, e a prova de isolamento acompanha a mudança.


**Estimativa, não medição:** com 100 aparelhos consultando uma vez por hora, espaçados uniformemente a cada 36 segundos, a pausa de cinco minutos não ocorre: o banco fica acordado 24 h/dia. A 0,25 CU, são 6 CU-h/dia e 180 CU-h em 30 dias, 180% da franquia de 100 CU-h; a cota Neon de processamento estouraria, sem dados para ordenar as demais.

**Proposta:** alinhar as consultas automáticas em janelas horárias comuns, preservando o intervalo máximo de uma hora e as ações imediatas.
