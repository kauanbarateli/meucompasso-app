# PR-08 · Pacote para a revisão independente

**Ainda não houve revisão de pessoa especialista.** Duas leituras por agentes de inteligência artificial (contrato e criptografia) geraram mudanças no formato; elas não substituem o parecer pedido aqui. As respostas abaixo foram escritas por quem desenhou. O critério "perguntas do revisor respondidas" só se cumpre quando quem revisar fizer as dele.

## O que entregar a quem revisa

A pasta `docs/provas/PR-08/` inteira. Ela não depende do restante do repositório e não contém segredo real.

Pedido: ler [desenho.md](desenho.md), rodar `verificador/conferir-tudo.sh` (instruções no [README](README.md)), tentar quebrar o desenho e preencher a folha no fim. Se possível, escrever a própria leitura dos vetores, o que daria uma implementação de outro autor.

## Perguntas esperadas, com a resposta do autor

**1. Um banco copiado por inteiro revela o quê?**
Metadados (quantidade, tamanhos aproximados, horários). Nome, endereço e conteúdo não. Com senha fraca, dá para achar a senha testando, ao custo de um Argon2id de 128 MiB por tentativa e por Cofre. Os vetores trazem as linhas que o servidor guardaria (`banco_copiado`) e conferem que nenhum texto nem chave aparece nelas.

**2. Um servidor invadido consegue baratear o ataque à senha?**
Não pelo custo: o aparelho recusa o que não está na lista (casos `custo_recusado`). Nem pelo sal, desde que o aparelho saiba a conta e o Cofre por conta própria; no primeiro contato e no navegador ele não sabe (D4). Pelo código da página, no navegador, captura a senha direto.

**3. O servidor vê o verificador a cada abertura. Isso entrega algo?**
Permite testar fora, ao mesmo custo de quem tem o banco, **cada senha digitada, inclusive as erradas**, que podem ser senhas da pessoa em outros serviços. Não abre envelope (há um caso com o verificador usado como segredo, recusado). Quem capturar o verificador e tiver a sessão **não troca envelope sem a prova da chave** e **não recebe o passe sem a prova própria** (D9, pergunta L). Quem observar uma abertura inteira apaga ou sobrescreve itens.

**4. Por que não há segredo de servidor protegendo os envelopes no banco?**
Perder esse segredo perderia todos os Cofres. Ver o ponto em aberto A.

**5. A chave de outra conta é recusada onde?**
No aparelho (`conferencia_nao_bate`), no servidor (`verificador_recusado`) e na cifra (`nao_autentico`). A recusa do servidor está simulada por uma comparação no conferidor: não existe API ainda.

**6. Redefinir a senha da conta abre o Cofre?**
Não: nada do Cofre deriva da conta. Não há sistema para testar isso aqui. É critério de MC27-01. Quem controlar a conta pode apagar o Cofre.

**7. Nonce aleatório de 96 bits é suficiente?**
Cada chave de envelope cifra uma vez, porque sal e segredo são sorteados no aparelho. A dos itens cifra uma vez por gravação de um Cofre pessoal, muito abaixo de 2^32. Não há contador.

**8. Por que HKDF direto sobre a chave de recuperação, sem Argon2id?**
São 160 bits aleatórios. Não há o que adivinhar.

**9. E se a troca de senha ou de chave cair no meio?**
É um comando só, depois da confirmação, com verificador e prova. Vale o antigo ou o novo. Resposta perdida se resolve pelo recibo da operação. Não testado: depende da API.

**10. O que um XSS em outra tela do produto faz?**
Se o Cofre estiver na mesma origem, pode capturar a senha. A CSP e o carregamento de página inteira reduzem e não resolvem. Ponto em aberto B.

## Pontos em aberto, onde o autor pede veredito

### Para a pessoa especialista

| | Questão | O que o autor propõe |
|---|---|---|
| A | Cifrar os envelopes no banco com um segredo guardado fora dele | Não, pelo risco de perder todos os Cofres. O revisor pode discordar |
| B | Origem separada só para o Cofre no navegador | Desejável. Contraria a arquitetura atual, de um só aplicativo web |
| D | **AES-GCM sem comprometimento de chave.** Acrescentar depois pode ser rebaixado: enquanto o cliente ler o formato sem comprometimento, um servidor invadido pode entregar esse | Aceitar no formato 1. **Decidir antes de haver dado gravado** |
| E | Falta de integridade do conjunto de itens (exclusão e volta de versões) | Aceitar e dizer |
| G | Biblioteca de Argon2id em WebAssembly | Fixar versão e integridade, e auditar ou trocar antes de MC27-04 |
| H | Mínimo de 15 caracteres na senha | Adotar |
| I | **Modelo de troca da chave do Cofre:** Cofre novo e itens recifrados no aparelho, em um comando que ainda não existe (D2) | Construir quando houver necessidade. O revisor diz se precisa existir antes do uso real |
| J | **O verificador da senha compensa, ou OPAQUE ([RFC 9807](https://www.rfc-editor.org/rfc/rfc9807)) volta à mesa?** O verificador evita o ataque sem limite com sessão roubada, e em troca mostra ao servidor invadido toda senha digitada | Manter o verificador |
| K | **128 MiB, t=3, p=1 basta contra placas de vídeo?** Não medi a taxa de um atacante | Proposta **não medida**: manter, junto do mínimo de 15 caracteres |
| L | **O passe de gravação deve exigir uma prova própria**, com rótulo como `cofre/1/chave/passe`? A prova das trocas não pode viajar a cada abertura | **Sim.** O verificador devolve só o envelope; o primeiro pedido de itens leva a prova e recebe o passe. Protege contra quem capturou só o verificador, não contra quem observou uma abertura inteira. Custa um pedido a mais. Já está nas exigências de MC27-01 e MC27-02 |

### Para quem responde pelo produto (não são do revisor)

| | Questão | O que o autor propõe |
|---|---|---|
| C | O navegador é aceitável, dado que não resiste a um servidor que altera o código? Ou o Cofre começa só no Mac, como o ticket prevê | Liberar os dois, dizendo o limite na tela |
| F | Prazo para cancelar o recomeço antes de apagar | Avaliar; hoje o desenho apaga na hora |

## Folha de parecer

Gravidade: **crítico** (expõe segredo ou perde dados sem o usuário errar), **alto**, **médio**, **baixo**. A prova só passa sem item crítico aberto.

| Item | Gravidade | Onde | O que acontece | O que sugere |
|---|---|---|---|---|
| | | | | |

- Quem revisou, e a relação com quem desenhou:
- O que foi examinado e o que ficou de fora:
- Comandos executados e resultado:
- Conclusão: seguro para construir · seguro com as mudanças acima · não seguro
- Data e assinatura:
