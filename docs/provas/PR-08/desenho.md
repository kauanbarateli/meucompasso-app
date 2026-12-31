# PR-08 · Desenho criptográfico do Cofre, formato 1

Data: 25/12/2026. Situação: **proposto, sem revisão de pessoa especialista**. Duas leituras por agentes de inteligência artificial geraram mudanças; elas não substituem a revisão independente.

Os blocos D1 a D15 são as decisões. Cada uma diz a ameaça que enfrenta, o motivo e o limite, ou seja, o que ela não resolve.

## 1. Resumo

- O Cofre é cifrado e decifrado no aparelho. O servidor guarda só dados cifrados e resumos.
- Uma chave aleatória de 256 bits, a **chave do Cofre**, protege os itens. Ela fica guardada duas vezes, cifrada: uma pela senha do Cofre e outra pela chave de recuperação.
- Para cada uma dessas vias há um **verificador**. O servidor só entrega o envelope depois que o verificador confere, e conta os erros. **A senha também tem verificador.**
- Para **trocar** um envelope, o aparelho também apresenta a **prova** de que abriu o Cofre. Para **ler e gravar itens**, apresenta uma prova própria e recebe um passe.
- No app de Mac o código vem instalado. No navegador ele vem do servidor a cada visita, e **contra um servidor que altere a página o navegador não protege**. Este é o limite mais importante do desenho.
- Perder a senha e a chave é perder o conteúdo. Ninguém recupera.

## 2. O que se protege e o que o servidor enxerga

Protegido: nome, endereço, usuário, senha, texto e tipo de cada item (login ou nota), a senha do Cofre, a chave de recuperação e a chave do Cofre.

O servidor **enxerga**: identificador da conta e do Cofre, quantos itens existem, o tamanho de cada um arredondado para múltiplos de 256 bytes, quando foram criados, alterados e excluídos, o número da versão, o sal e o custo da derivação, o endereço de rede e a hora de cada tentativa de abrir.

## 3. Modelo de ameaças

| Ameaça | O que o invasor consegue | O que segura | O que sobra |
|---|---|---|---|
| **Banco ou cópia copiados** (só leitura) | Envelopes, sal, custo, resumos dos verificadores e das duas provas e os metadados acima. Pode tentar senhas fora do servidor, sem limite de tentativas | Itens cifrados com chave aleatória. Cada tentativa de senha custa um Argon2id de 128 MiB e vale para um Cofre só (D4). A chave de recuperação tem 160 bits e não se adivinha | **Senha fraca cai.** A força da senha é a única defesa nesse caso ([tabela](#63-quanto-vale-a-senha)) |
| **Servidor invadido** (grava e altera) | Tudo acima, mais: apagar, esconder, reapresentar versões antigas, pedir custo fraco, mentir sobre conta e Cofre, receber o verificador de cada senha digitada, inclusive as erradas, e **mudar o código da página** | Custo em lista fechada e sal preso ao dono no aparelho (D4). Envelope preso à conta, ao Cofre, ao item e à versão (D7). Verificador não abre nada (D5). No Mac, o código não vem do servidor | No navegador, página adulterada captura a senha digitada (D13). Quem mentir sobre conta e Cofre no primeiro contato volta a testar todos com uma tabela só (D4). Exclusão e retorno de versões antigas não são detectados (D12) |
| **Sessão roubada** | Ler o sal e a situação do Cofre. Tentar senha ou chave pela API | Sem o verificador certo não há envelope nem itens, nem gravação. Sem a prova não se troca envelope (D5). Cinco erros livres, depois espera que dobra (D8) | Pode atrasar o dono em até 1 hora, errando de propósito. Pode pedir o recomeço se também conseguir entrar de novo na conta (D11). Em conta sem Cofre, pode criar um. Com senha que a pessoa não conhece, ela não o abre e precisa apagar. **Se ele já souber a senha que a pessoa usa, cria um que ela abre**, fica com a chave do Cofre e lê o que for posto nele enquanto alcançar os dados. O aplicativo avisa quando encontra um Cofre que não foi ele que configurou (D11). Quem capturou só o verificador não recebe o passe (D9). Quem capturou uma abertura inteira apaga ou sobrescreve itens, sem conseguir lê-los |
| **Conta tomada pelo e-mail** (senha da conta redefinida) | O mesmo de uma sessão roubada | A senha do Cofre não tem relação com a da conta. E-mail não abre o Cofre (D1) | Pode **apagar** o Cofre pelo recomeço, se redefinir a senha da conta antes (D11) |
| **Aparelho perdido** | No navegador, a sessão. No Mac, o token no Keychain e o app | Nada secreto do Cofre é gravado no aparelho: nem chave, nem item, nem cópia local. Bloqueio por inatividade, por sono e por tela bloqueada. Revogar o aparelho em Ajustes | Aparelho desbloqueado com o Cofre aberto está exposto. Área de transferência e histórico de outros programas |
| **Chave ou envelope de outra conta** | Tentar abrir o Cofre de B com a chave de A, ou mover envelope de A para B | Recusa em três pontos: a conferência da chave no aparelho, o verificador no servidor e a autenticação do envelope (D6, D7) | Nenhum conhecido |
| **Extensão do navegador** com acesso à página | Ler a senha digitada e tudo o que está aberto | Nada. Uma extensão com essa permissão é parte da página | Não protegido. A tela orienta usar o app ou um perfil sem extensões |
| **Página alterada na entrega** (servidor, conta de hospedagem, dependência, script de terceiro, XSS em qualquer tela do produto) | Capturar senha, chave e itens | CSP estrita na rota do Cofre, nenhum script de terceiro, dependências fixadas. Diminuem a chance, não eliminam | No navegador, **não protegido** contra quem controla o que o servidor entrega (D13) |
| **Registros e diagnóstico** | Ler o que o serviço anota | Nenhum segredo, verificador ou prova é registrado. Verificador e prova só viajam no corpo de um pedido POST (D9) | Depende de teste no ticket que criar a API |
| **Aparelho já comprometido** (programa malicioso, outro usuário administrador) | Tudo | Nada | **Nenhum desenho protege um aparelho já comprometido.** |

## 4. Formato 1

### 4.1 Notação

- `PAE(peças)`: codificação sem ambiguidade do [PASETO](https://github.com/paseto-standard/paseto-spec/blob/master/docs/01-Protocol-Versions/Common.md): `LE64(quantidade)` e, para cada peça, `LE64(tamanho) || bytes`.
- Textos em UTF-8.
- **Identificadores** de conta, Cofre e item: UUID na forma `8-4-4-4-12`, **sempre em minúsculas**. O aparelho reescreve maiúsculas antes de usar e recusa qualquer outra forma (`identificador_invalido`).
- **Versão de item:** inteiro de 1 a 2^53-1, escrito em decimal, sem zero à esquerda. Zero, negativo, fração, texto, valor lógico ou maior que o teto são recusados (`versao_invalida`). O JSON não distingue `3` de `3.0`, e os dois valem 3.
- `HKDF(segredo, info)`: HKDF-SHA-256 ([RFC 5869](https://www.rfc-editor.org/rfc/rfc5869)) com sal vazio e saída de 32 bytes.
- `dono` significa o par `conta, cofre`. A **conta vem sempre da sessão**, nunca do que o Cofre guardado diz.
- Bytes viajam em base64url sem preenchimento.

### 4.2 Chaves

| Nome | Como nasce | Onde vive |
|---|---|---|
| Chave do Cofre | 32 bytes aleatórios. **Uma por `vault_id`, para sempre** | Só na memória. Guardada cifrada, em dois envelopes |
| Chave dos itens | `HKDF(chave do Cofre, PAE("cofre/1/itens/chave", dono))` | Só na memória |
| Sal do Argon2id | `SHA-256(PAE("cofre/1/senha/sal", dono, sal guardado))`, 32 bytes. O sal guardado tem 16 bytes sorteados no aparelho | Calculado a cada uso |
| Raiz da senha | `Argon2id(normalizada(senha), sal do Argon2id, m=131072 KiB, t=3, p=1, versão 0x13, 32 bytes)` | Só na memória |
| Raiz de recuperação | 20 bytes aleatórios (160 bits) | Com a pessoa, escrita. Na memória só durante o uso |
| Chave de envelope, por via | `HKDF(raiz, PAE("cofre/1/{via}/chave", dono))` | Só na memória |
| Verificador, por via | `HKDF(raiz, PAE("cofre/1/{via}/verificador", dono))` | Enviado ao servidor para conferir. O servidor guarda só `SHA-256(verificador)` |
| Prova da chave | `HKDF(chave do Cofre, PAE("cofre/1/chave/prova", dono))` | Enviada ao trocar envelope. O servidor guarda só `SHA-256(prova)`, gravado na configuração |
| Prova do passe | `HKDF(chave do Cofre, PAE("cofre/1/chave/passe", dono))` | Enviada no primeiro pedido de itens (D9). O servidor guarda só `SHA-256(prova do passe)`, gravado na configuração. **Ainda sem vetor** (MC27-01) |

`{via}` é `senha` ou `recuperacao`.

`normalizada(senha)`: todo espaço da categoria Unicode Zs vira U+0020 e o resultado passa por NFC. NFC é o que o [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html) pede. A troca dos espaços segue o perfil OpaqueString do [RFC 8265](https://www.rfc-editor.org/rfc/rfc8265). Maiúsculas, largura e sinais não mudam.

### 4.3 Envelope

```text
01 || nonce (12 bytes aleatórios) || AES-256-GCM(chave, nonce, AAD, claro) com etiqueta de 16 bytes
```

| Envelope | Chave | AAD | Claro |
|---|---|---|---|
| Da chave do Cofre, por via | chave de envelope da via | `PAE("cofre/1/{via}/envelope", dono)` | chave do Cofre. Envelope de **exatamente 61 bytes** |
| De item | chave dos itens | `PAE("cofre/1/item", dono, item_id, versão)` | item preenchido. Envelope de **29 bytes mais um múltiplo de 256 maior que zero**, até 32.797 |

**Item.** Um JSON com `title`, `kind` (`login` ou `note`), `username`, `password`, `url` e `note`. Antes de cifrar, recebe preenchimento ISO/IEC 7816-4 (um byte `0x80` e zeros) até o próximo múltiplo de 256. O JSON tem no máximo 32.767 bytes.

**Recusas ao abrir**, com código estável, nesta ordem:

| Código | Quando |
|---|---|
| `envelope_invalido` | menos de 29 bytes |
| `versao_desconhecida` | primeiro byte diferente de 1, ou `format` da consulta fora da lista que o cliente aceita |
| `tamanho_de_chave_invalido` | envelope da chave com tamanho diferente de 61 |
| `item_grande_demais` | envelope de item acima de 32.797 bytes (o mesmo código ao tentar cifrar um JSON acima de 32.767) |
| `tamanho_de_item_invalido` | envelope de item sem um número inteiro de blocos, ou sem bloco nenhum |
| `nao_autentico` | chave, AAD ou bytes não conferem |
| `preenchimento_invalido` | decifrou, mas o preenchimento não é o esperado |

Identificador ou versão fora da forma canônica são recusados antes de tudo isso.

### 4.4 Chave de recuperação escrita

```text
N      = segredo (160 bits) seguido de 20 bits de conferência
conferência = 20 primeiros bits de SHA-256(PAE("cofre/1/recuperacao/conferencia", dono, segredo))
escrita = 36 caracteres do alfabeto de Crockford (0-9 e A-Z sem I, L, O, U), em 9 grupos de 4
```

Exemplo sintético, dos vetores: `cofres.a.recuperacao.written` em [vetores/cofre-v1.json](vetores/cofre-v1.json).

Na leitura, espaços e hifens saem, minúsculas viram maiúsculas, `O` vale `0`, `I` e `L` valem `1`. Recusas: `chave_malformada` e `conferencia_nao_bate`.

A conferência serve para avisar erro de digitação e chave de outra conta **antes** de falar com o servidor. Um erro aleatório passa por ela em cerca de uma vez em um milhão e ainda é recusado pelo verificador.

### 4.5 O que o servidor guarda

| Tabela | Campos |
|---|---|
| `vaults` | `owner_id`, `vault_id`, `format` (1), `state` (`unconfirmed` ou `confirmed`), `revision`, `generation`, `kdf`, `password_salt`, `password_envelope`, `password_verifier_hash`, `recovery_envelope`, `recovery_verifier_hash`, `key_proof_hash`, `pass_proof_hash`, contadores de erro por via |
| `vault_retired_ids` | `owner_id`, `vault_id` aposentado (D11) |
| `vault_items` | `owner_id`, `item_id`, `version`, `envelope`, `deleted_at` |

Nomes propostos. Vale a regra da arquitetura: política por linha, titular em toda referência, e nenhuma outra tabela aponta para estas.

## 5. Decisões

### D1 · A senha do Cofre é separada da senha da conta, e há uma única chave de recuperação

- **Ameaça:** conta ou e-mail tomados abrirem o Cofre.
- **Motivo:** decisão D21 e ADR 0010 da documentação do produto. O login só dá acesso a dados cifrados.
- **Limite:** são dois segredos para a pessoa cuidar. Perdidos os dois, não há volta.

### D2 · Chave do Cofre aleatória, uma por `vault_id`, guardada em dois envelopes

- **Ameaça:** ter de recifrar tudo a cada troca de senha e deixar itens para trás numa queda.
- **Motivo:** trocar senha ou chave de recuperação regrava só um envelope. Os itens não mudam.
- **Regra:** um `vault_id` tem uma única chave do Cofre, para sempre. Trocar a chave do Cofre, no futuro, é **criar um Cofre novo** (novo `vault_id`, nova chave) e recifrar os itens no aparelho em um comando só, que exige o verificador e a prova do Cofre atual. Não precisa de campo novo no formato 1.
- **Limite:** esse comando **não existe ainda**. Hoje a única forma de trocar a chave do Cofre é recomeçar, perdendo os itens. Quem já obteve a chave continua abrindo os itens que conseguir ler, com senha trocada ou não. O servidor não tem como conferir que uma chave nova é mesmo nova: é regra do aparelho.

### D3 · Argon2id com m=128 MiB, t=3, p=1

- **Ameaça:** tentativa de senhas em placas de vídeo depois de um vazamento.
- **Motivo:** o Argon2id é o recomendado pelo [RFC 9106](https://www.rfc-editor.org/rfc/rfc9106). A segunda opção recomendada lá é 64 MiB, t=3, p=4. Dobramos a memória porque o desbloqueio [mediu folga](medidas.md). Usamos p=1 porque p maior que 1 não acrescenta custo a quem desbloqueia em WebAssembly de uma linha de execução só: a memória e o trabalho totais são os mesmos. O mínimo da [OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) (19 MiB, t=2, p=1) fica bem abaixo.
- **Limite:** o navegador não tem Argon2id no WebCrypto (há um [rascunho](https://wicg.github.io/webcrypto-modern-algos/)). Dependemos de uma biblioteca em WebAssembly, `hash-wasm` 4.13.0 na prova, e não verifiquei auditoria independente dela. Aparelhos lentos vão demorar mais. O tempo no M1 **não foi medido**.

### D4 · O aparelho não obedece ao servidor no custo nem no sal

- **Ameaça:** um servidor invadido entrega `m=8 MiB, t=1`, a pessoa digita a senha e o servidor recebe um verificador barato de quebrar. Ou entrega o mesmo sal a todos e testa as senhas de todos com uma tabela só.
- **Motivo, custo:** a própria função de derivação recusa (`custo_recusado`) qualquer algoritmo, memória, passagens, trilhas ou tamanho de sal fora da lista do formato, e qualquer campo que não seja número onde se espera número, inclusive valor lógico. O tamanho de sal declarado e o entregue têm de ser os da lista.
- **Motivo, sal:** o que vai ao Argon2id é o sal guardado **preso à conta e ao Cofre** (seção 4.2). O mesmo sal e a mesma senha dão raízes diferentes em cada Cofre.
- **Limite do sal:** só segura se o aparelho souber a conta e o Cofre **por conta própria**. No primeiro contato os dois vêm do servidor. Um servidor invadido que minta, dizendo a todos a mesma conta, o mesmo `vault_id` e o mesmo sal, volta a ter uma tabela só.
- **O que o app de Mac pode guardar para reconhecer a mentira**, depois da primeira abertura certa, e que não é segredo: a conta daquele login, o `vault_id` e o custo usado. Então recusa outra conta para o mesmo login, recusa custo menor e, se o `vault_id` mudar, avisa e pede confirmação **antes** de a senha ser digitada. Uma mudança é legítima só depois de recomeço ou reconfiguração em outro aparelho. Num Mac novo não há nada guardado.
- **O que o navegador não consegue:** guardar essa memória de forma confiável. O armazenamento pertence ao código que o servidor entrega, um perfil novo é sempre primeiro contato, e quem altera o código ignora qualquer lembrança.
- **Limite do custo:** subir o custo exige publicar antes um cliente que aceite o novo conjunto (D15).

### D5 · Verificador para as duas vias, e prova da chave para trocar envelope

- **Ameaça:** sessão roubada baixa o envelope da senha e tenta senhas fora do servidor, sem limite. Ou quem capturou um verificador e tem a sessão troca os dois envelopes por lixo e destrói o Cofre sem ler nada.
- **Motivo, verificador:** o servidor só entrega o envelope depois do verificador certo, e conta os erros. Itens e gravações exigem também o passe (D9). O verificador sai da mesma raiz por outro rótulo de HKDF, então não serve como chave: não abre envelope nem item.
- **Motivo, prova:** só quem abriu o Cofre sabe calculá-la, porque ela sai da chave do Cofre. **Todo comando que troca envelope exige o verificador atual e a prova**, inclusive na recuperação. Sem ela, `prova_recusada`.
- **Resposta à pergunta do ticket:** **sim, a senha também precisa de um verificador.**
- **O que o verificador entrega a um servidor invadido:** ele recebe o verificador de **toda** senha digitada, **inclusive as erradas**, que podem ser senhas da própria pessoa em outros serviços (a da conta, a do banco). Cada uma pode ser testada fora, ao custo de um Argon2id por tentativa.
- **Limite:** não ajuda contra cópia do banco, onde o resumo do verificador permite testar senhas ao mesmo custo do envelope. A prova das trocas **não protege os itens**: isso é o papel do passe, com prova própria (D9). As duas provas são as mesmas por toda a vida do Cofre: capturada uma vez, cada uma continua valendo.

### D6 · A chave de recuperação leva conferência presa à conta

- **Ameaça:** chave de outra conta, ou erro de digitação, tratados como falha misteriosa ou gastando tentativas.
- **Motivo:** o aparelho recusa na hora.
- **O que a conferência revela:** a quem tem **parte** da chave escrita, e sabe a conta e o `vault_id`, um teste **fora do servidor** que vale 20 bits: descarta palpites sem consultar ninguém, e um errado passa a cada cerca de 1 milhão. A quem acha a chave em papel e tem uma lista de contas, com o `vault_id` de cada uma, diz **a qual delas ela pertence**.
- **Limite:** 20 bits detectam engano, não são defesa contra ataque. A defesa são o verificador e a autenticação do envelope. Se a pessoa salvar a chave em arquivo ou copiar, ela fica legível no disco ou na área de transferência.

### D7 · AES-256-GCM, com conta, Cofre, item e versão na AAD

- **Ameaça:** servidor trocar envelopes entre contas, itens ou versões.
- **Motivo:** AES-GCM existe no WebCrypto e no WebKit sem biblioteca extra. Cada envelope é autenticado com o lugar a que pertence, na forma canônica da seção 4.1, e o tamanho é conferido antes de decifrar. Cada chave de envelope cifra uma única vez **desde que o sal e o segredo sejam sorteados no aparelho** a cada troca; se o aparelho aceitasse um sal vindo de fora, isso não valeria. A chave dos itens cifra uma vez por gravação, muito abaixo do limite de 2^32 com nonce aleatório do [NIST SP 800-38D, seção 8.3](https://csrc.nist.gov/pubs/sp/800/38/d/final).
- **Limite:** o AES-GCM não é comprometido com a chave: é possível fabricar um envelope que abre com mais de uma. Aqui quem poderia explorar isso é o servidor, que já recebe o verificador e testa senhas direto. Fica como pergunta ao revisor. Um nonce repetido quebraria o sigilo, e dependemos do gerador aleatório do sistema.

### D8 · Limite de tentativas por conta e por via

- **Ameaça:** adivinhar senha ou chave pela API.
- **Motivo:** 5 erros livres, depois espera que dobra de 1 minuto até 1 hora. O acerto zera o contador daquela via. Contadores separados, para quem erra a senha de propósito não travar a recuperação. O erro é contado **antes** de comparar, na mesma transação, para pedidos simultâneos não passarem do limite. **Todo comando que recebe verificador conta no mesmo contador da abertura**, inclusive as trocas: sem isso, a diferença entre `verificador_recusado` e `prova_recusada` testaria senha sem limite.
- **Limite:** nunca bloqueia para sempre, então um atacante paciente tem 24 tentativas por dia por via. A tabela de limites de partida da arquitetura só traz a chave de recuperação; a senha precisa de linha própria.

### D9 · Depois de abrir, um passe curto para ler e gravar, pedido com prova própria

- **Ameaça:** sessão roubada, sozinha ou com um verificador capturado, ler itens cifrados, sobrescrevê-los ou excluí-los.
- **Motivo:** com o verificador certo, o servidor entrega **só o envelope**. O aparelho abre o Cofre e calcula a prova do passe. O primeiro pedido de itens leva essa prova, e o servidor devolve um passe preso à sessão e à `generation` do Cofre, com validade de 5 minutos renovada pelo uso. Ler e gravar itens exige o passe. O passe fica só na memória. Todo comando de gravação nomeia o `vault_id`, e o servidor recusa o que não for o atual. Verificador e prova viajam só no corpo de um `POST`, nunca no endereço.
- **Por que uma prova própria:** a das trocas autoriza destruir os envelopes e vale por toda a vida do Cofre, então não pode viajar a cada abertura. Cada uma tem seu rótulo, e uma não serve no lugar da outra.
- **Limite:** protege contra quem capturou **só o verificador**. Quem observa uma abertura inteira (extensão, página adulterada, servidor invadido) fica também com a prova do passe, que vale por toda a vida do Cofre. É código de servidor, e um servidor invadido o ignora. O passe não existe em nenhuma peça comum da arquitetura e precisa ser construído no Cofre.
- **Situação:** proposta do autor, para a pessoa revisora confirmar (pergunta L). O resumo é gravado na configuração, por isso tem de entrar antes de existir Cofre gravado. Os vetores e as duas implementações ainda **não** cobrem o rótulo novo.

### D10 · Trocas atômicas, com a chave nova confirmada antes

- **Ameaça:** queda no meio deixar a pessoa sem nenhuma via.
- **Motivo:** o aparelho gera a chave nova, mostra, pede a confirmação e **só então** manda um único comando com os envelopes e resumos novos, condicionado à `revision`, ao verificador atual e à prova da chave. Ou tudo troca, ou nada. Cada troca aumenta a `generation`, o que encerra o Cofre aberto nos outros aparelhos no próximo contato.
- **Na recuperação:** a chave antiga deixa de valer **no servidor** **no momento dessa troca**, não no primeiro uso. Se a pessoa desistir antes, a chave antiga continua valendo, e é isso que a protege.
- **Limite:** **trocar a senha ou a chave não protege depois de um vazamento.** Quem tem a credencial antiga e **qualquer** cópia do envelope antigo abre a chave do Cofre para sempre, e com ela os itens que conseguir ler. Os 30 dias da proposta de cópias valem só para as cópias do próprio servidor, não para as de quem vazou ou copiou.

### D11 · Configurar e recomeçar

- **Ameaça:** item gravado antes de a chave estar guardada, configuração pela metade ou destruição do Cofre por quem não é o dono.
- **Motivo, configuração:** o Cofre nasce `unconfirmed`, sem aceitar itens. A pessoa digita parte da chave e o aparelho envia a confirmação **nomeando o `vault_id`** e a `revision` que ele criou, para ninguém trocar o Cofre no intervalo. A `revision` sozinha não diz de qual Cofre se fala.
- **`vault_id` novo sempre:** cada configuração, reconfiguração e recomeço sorteia `vault_id`, chave do Cofre, sal e chave de recuperação novos. O servidor **guarda os `vault_id` aposentados da conta**, desde a primeira reconfiguração, e também no recomeço, e recusa o atual e os aposentados (`cofre_repetido`). A lista tem de nascer com a primeira troca, porque depois não dá para reconstruí-la. Sem ela, um `vault_id` que voltasse faria um pedido atrasado do Cofre antigo ser aceito no novo. São só identificadores aleatórios, apagados junto com a conta. Configurar por cima de um Cofre confirmado dá `cofre_ja_existe`. Um servidor invadido ignora tudo isso.
- **Aviso de Cofre alheio:** o aplicativo avisa quando encontra um Cofre que não foi ele que configurou, **antes** de guardar item nele. Ameaça: o Cofre criado por outra pessoa com a senha que a dona da conta usa (seção 3). Limite: num aparelho novo o aviso aparece mesmo quando o Cofre é legítimo, e o navegador não guarda essa lembrança de forma confiável (D4).
- **Motivo, recomeço (perdeu as duas):** não há verificador possível. Exige entrar de novo na conta na hora (a senha dela, ou o método de entrada que ela usar), confirmação explícita e aviso por e-mail. Apaga o Cofre e os itens, nada mais.
- **Limite:** quem controlar a conta consegue **apagar** (nunca ler). Um prazo de desistência antes de apagar reduziria isso e é decisão de produto em aberto.

### D12 · O que não se autentica

- **Ameaça:** servidor omitir itens, desfazer exclusões ou devolver uma versão antiga inteira.
- **Motivo de não tratar:** exigiria um índice autenticado do Cofre, com conflito a cada gravação em dois aparelhos.
- **Limite:** nada disso é detectado. `deleted_at`, a ordem e o conjunto dos itens são confiados ao servidor. O conteúdo de cada versão continua autêntico.
- **Conflito entre aparelhos:** duas edições a partir da mesma versão teriam a mesma AAD e seriam indistinguíveis. Por isso o servidor só aceita a versão `n+1` se a atual for `n`. Quem perde **recifra a própria edição como cópia, com `item_id` novo**, e as duas continuam existindo.

### D13 · Navegador e Mac

| | Navegador | App de Mac |
|---|---|---|
| Origem do código | Servidor, a cada visita | Pacote instalado e assinado |
| Protege contra cópia do banco | Sim, pela força da senha | Sim, pela força da senha |
| Protege contra servidor que altera o código | **Não** | Sim, **se** a assinatura das atualizações não estiver ao alcance do servidor |
| Bloqueio | Sair da tela, trocar de conta, 5 minutos sem uso | Os mesmos, mais sono e tela bloqueada |
| Área de transferência | Limpeza tentada, pode ser recusada | Limpeza garantida pelo app |

- **Ameaça:** página alterada na entrega.
- **Motivo:** é a mesma implementação nos dois, para existir uma vez só. No Mac ela roda no WKWebView a partir do pacote local. A [prova](medidas.md) mostrou que um esquema próprio conta como contexto seguro, com WebCrypto, trabalhador de módulo e WebAssembly sob esta política: `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'`.
- **No navegador, exigido dos tickets seguintes:** a rota do Cofre carrega como página inteira, com CSP própria, sem script de terceiro, sem medição de uso e sem script embutido sem nonce.
- **No Mac, exigido:** nada remoto dentro da janela, mensagens da ponte em lista fechada, atualização assinada com chave fora do servidor web.
- **Limite:** um XSS em qualquer tela da mesma origem pode mostrar um Cofre falso ou agir dentro do verdadeiro. A separação entre módulos é de compilação e não isola em execução. Uma origem só para o Cofre isolaria melhor e contraria a arquitetura atual; fica como pergunta.

### D14 · Memória e bloqueio

- **Ameaça:** segredo sobrar na memória depois do bloqueio.
- **Motivo:** cada derivação roda em um trabalhador novo, encerrado em seguida. Vetores de bytes são zerados. Ao bloquear, o aparelho descarta referências e o passe.
- **Na construção:** esta prova passa a chave do Cofre em bytes, porque calcula dela a chave dos itens e a prova. O produto deve abrir o envelope com `unwrapKey`, direto para uma chave HKDF não exportável, e usar `deriveKey` para a chave dos itens e `deriveBits` para a prova. Testei isso só no Node 26.13.0, não nos navegadores. Ao trocar senha ou chave, a chave do Cofre volta a bytes por um instante, para ser guardada no envelope novo.
- **Limite:** **JavaScript não garante apagar memória.** A senha chega como texto imutável. "Os dados saem da memória" só pode significar que ninguém mais os referencia. Recarregar a página ao bloquear ajuda, sem garantir.

### D15 · Formatos e custos antigos convivem com os novos

- **Ameaça:** um cliente novo não ler o Cofre antigo, um antigo não entender o novo, ou um servidor invadido empurrar para o mais fraco.
- **Regras:** a versão N usa rótulos `cofre/N/...`, e o primeiro byte do envelope diz N. O cliente novo guarda os rótulos e os custos antigos e lê cada Cofre pelo `format` e pelo `kdf` dele, desde que estejam na lista. Só **passa a escrever** com o novo quando toda versão de aplicativo ainda aceita souber ler: primeiro sai quem lê, depois quem escreve.
- **Custo novo no formato 1:** entra na lista, e o envelope da senha é regravado com ele pelo comando comum de troca de senha (verificador e prova), na abertura seguinte, quando o aparelho tem a senha. **Formato novo do Cofre inteiro** é um Cofre novo, como em D2.
- **Limite do custo:** onde o aparelho **não lembra** o custo (navegador, Mac novo), contra um servidor invadido vale sempre o menor custo ainda aceito. O Mac que lembra recusa custo menor (D4). Para quem não lembra, o custo novo só protege quando o antigo sai da lista. Tirá-lo da lista impede abrir pela senha o Cofre que não foi regravado; a chave de recuperação não depende do custo e continua abrindo.
- **Limite do formato:** enquanto o cliente ler o formato 1, um servidor invadido pode apresentar o 1, inclusive o Cofre antigo depois de uma troca de chave. O Mac que guardou o `vault_id` novo avisa antes de a senha ser digitada; o navegador não.

## 6. Parâmetros e limites

### 6.1 Parâmetros

| Parâmetro | Valor |
|---|---|
| Argon2id | m=131072 KiB, t=3, p=1, versão 0x13, saída de 32. Sal guardado de 16 bytes; ao Argon2id vão 32 (seção 4.2) |
| Cifra | AES-256-GCM, nonce de 12 bytes, etiqueta de 16 |
| Derivação | HKDF-SHA-256, sal vazio |
| Chave de recuperação | 160 bits mais 20 de conferência |
| Preenchimento | blocos de 256 bytes, item até 32 KiB |
| Senha do Cofre (proposta) | de 15 a 256 caracteres, fora de uma lista de senhas comuns guardada no repositório, sem regra de composição |
| Tentativas (proposta) | 5 livres por via, depois 1 minuto dobrando até 1 hora |
| Passe de Cofre aberto (proposta) | 5 minutos, renovado pelo uso |

A regra da senha segue o [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html) para segredo usado como fator único (mínimo de 15, sem regra de composição). Aqui aplicada por analogia. É o que muda para a pessoa e **precisa de aprovação**.

### 6.2 Limites conhecidos, em uma lista

1. No navegador, quem controlar o servidor pode capturar a senha.
2. Senha fraca não resiste a uma cópia do banco.
3. Aparelho comprometido ou extensão com acesso à página leem tudo.
4. Servidor pode apagar, esconder ou voltar versões sem ser notado.
5. A chave do Cofre não gira sem criar outro Cofre, e o comando que faria isso sem perder itens não existe ainda.
6. Trocar a senha ou a chave não protege quem já teve a antiga e um envelope antigo vazados.
7. Quem controlar a conta pode apagar o Cofre.
8. Memória do JavaScript não é apagável com garantia.
9. O servidor vê quantidade, tamanhos aproximados e horários.
10. A biblioteca de Argon2id não teve a auditoria verificada.
11. O sal preso ao dono depende de o aparelho saber a conta e o Cofre. No primeiro contato, e sempre no navegador, ele acredita no servidor.
12. Um servidor invadido testa também as senhas erradas que a pessoa digitar.
13. Quem capturar uma abertura inteira (verificador e prova do passe) e tiver a sessão apaga ou sobrescreve itens.
14. Numa conta sem Cofre, quem tiver a sessão e já souber a senha que a pessoa usa cria um Cofre que ela abre.

### 6.3 Quanto vale a senha

Tempo médio para acertar, **supondo** a taxa de tentativas. A taxa real contra 128 MiB **não foi medida** e não encontrei número publicado que valha citar.

| Segredo | 100 por segundo | 10 mil por segundo | 1 milhão por segundo |
|---|---|---|---|
| Senha comum com variações (~30 bits) | 62 dias | 15 horas | 9 minutos |
| ~40 bits | 170 anos | 1,7 ano | 6 dias |
| 4 palavras sorteadas (51,7 bits) | 580 mil anos | 5,8 mil anos | 58 anos |
| 5 palavras (64,6 bits) | bilhões de anos | dezenas de milhões | 450 mil anos |
| Chave de recuperação (160 bits) | fora de alcance | fora de alcance | fora de alcance |

Comprimento não é entropia: 15 caracteres de uma frase conhecida podem valer menos que 30 bits.

## 7. Fluxos

| Fluxo | O aparelho | O servidor |
|---|---|---|
| Consultar | pede a situação | devolve `format`, `vault_id`, `state`, `kdf`, sal, `revision`, `generation`. Nenhum envelope. **Antes de derivar qualquer coisa**, o aparelho confere o `format` contra a lista dos que aceita, hoje só o 1 (`versao_desconhecida`), e o custo (D4). Sem o `format` não saberia qual formato montar quando dois usarem o mesmo `kdf`. Sem o `vault_id` um aparelho novo não lê a chave de recuperação nem deriva nada |
| Configurar | sorteia `vault_id`, chave do Cofre, sal e chave de recuperação; gera envelopes e resumos, inclusive os das duas provas | recusa `vault_id` atual ou aposentado; grava como `unconfirmed` |
| Confirmar | confere a parte digitada, envia `vault_id` e `revision` | muda para `confirmed` se os dois forem os atuais |
| Abrir | deriva, envia o verificador | conta, compara em tempo constante, devolve o envelope da via, e só ele |
| Pedir o passe | abre o envelope, calcula a prova do passe e a envia no primeiro pedido de itens | compara com o resumo e devolve o passe |
| Ler e gravar itens | cifra e decifra, nomeando o `vault_id` | exige o passe, a `generation` atual e o `vault_id` atual; versão `n+1` só sobre `n` |
| Trocar a senha | novo sal, novo envelope, mesma chave do Cofre | um comando, com verificador atual **e prova** |
| Trocar a chave | gera, confirma, envia | um comando, com verificador atual **e prova** |
| Recuperar | abre pela chave, define senha e chave novas, confirma | um comando que troca as duas vias, com o verificador de recuperação **e a prova** |
| Perdeu as duas | explica a perda | recomeço (D11); o `vault_id` vai para os aposentados |

Respostas de recusa seguem os códigos comuns da arquitetura. A espera usa `limite`. Verificador errado e Cofre de outra conta respondem igual.

## 8. O que os tickets seguintes precisam fazer

| Ticket | Exigência que este desenho cria |
|---|---|
| MC27-01 | Lista fechada de formatos e custos no cliente, conferida antes de derivar. Argon2id em trabalhador novo. CSP própria e carregamento de página inteira no Cofre. Nenhum verificador ou prova em registro, recibo ou diário. Ao criar a senha, **recusar caracteres não atribuídos, de controle e substitutos isolados** e **contar o tamanho por ponto de código, depois de normalizar**. **Sortear sal e nonce dentro do módulo**, sem aceitar de quem chama. Abrir com `unwrapKey` e derivar com `deriveKey` (D14). No Mac, guardar conta, `vault_id` e custo (D4). **Confirmar nomeia o `vault_id`**, não só a `revision`. **Guardar os `vault_id` aposentados da conta e recusá-los, desde a primeira reconfiguração**, porque depois não dá para reconstruir a lista. **Coluna do resumo da prova do passe**, gravado na configuração, com vetor para o rótulo `cofre/1/chave/passe`. Vetores rodando no navegador e no WKWebView |
| MC27-02 | Passe de Cofre aberto, **só com a prova própria**: o verificador devolve apenas o envelope. **Gravação condicionada à versão** (`n+1` só sobre `n`) e conflito resolvido com cópia de `item_id` novo. **Resultado de operação iniciada antes do bloqueio é descartado.** Bloqueio conforme D14, com a redação do limite de memória |
| MC27-03 | Trocas em um comando só, depois da confirmação, com verificador e prova. **Resposta perdida depois da troca é resolvida pelo recibo da mesma operação, antes de dizer à pessoa qual chave vale.** Contadores por via, contados antes da comparação; **fixar em qual erro começa a espera e o que acontece com o contador quando ela vence**, e **o que o passe guarda e o que o renova**. **Todo comando que recebe verificador conta no mesmo contador de erros da abertura**, senão `prova_recusada` vira um teste de senha sem limite. Recomeço com senha da conta e aviso, **e `vault_id` aposentado também no recomeço**. **O aplicativo avisa se encontrar um Cofre que não foi ele que configurou** |
| LG-01 e LG-02 | A exclusão da conta apaga o Cofre e a lista de `vault_id` aposentados. A exportação só pode levar dados cifrados, e hoje não haveria como abri-los fora do produto: precisa de decisão |
| MC27-04 | Entregar [perguntas-do-revisor.md](perguntas-do-revisor.md) e este pacote a quem revisar o código |

## 9. Alternativas descartadas

| Alternativa | Por que não |
|---|---|
| Kit em duas partes do projeto antigo | Fora por decisão do ticket |
| [OPAQUE](https://www.rfc-editor.org/rfc/rfc9807) para a senha | Esconderia o verificador do servidor, mas um servidor invadido ainda testaria senhas, e não muda nada quanto à página adulterada. Acrescenta protocolo e biblioteca |
| Senha mais segredo guardado no aparelho (dois fatores de decifragem) | Cada aparelho novo precisaria do segredo. A chave única (D21) é via de recuperação, não segundo fator |
| PBKDF2, que o navegador já tem | Não exige memória, e placas de vídeo ganham muito |
| XChaCha20-Poly1305 | Não existe no WebCrypto |
| Segredo do servidor cifrando os envelopes no banco | Tornaria uma cópia só do banco inútil para testar senhas. Perder o segredo perderia todos os Cofres. Fica como pergunta ao revisor |

## 10. Origem

Ideias vistas no projeto anterior, revisão `61a4f73d`, em `src/core/cofre` e `src/adapters/crypto`: trabalhador descartável por derivação, chave de sessão não exportável, AAD com o dono. **Nenhum código foi copiado.** Mudou: sem kit em duas partes, custo de 64 para 128 MiB, AAD por PAE no lugar de textos unidos com dois-pontos, verificadores, prova da chave, sal preso ao dono e recusa de custo.

As falhas publicadas em 2026 sobre servidor malicioso em gerenciadores de senha ([Scarlata e outros](https://eprint.iacr.org/2026/058), USENIX Security 2026) orientam D4, D7 e D12. Vi o resumo, não reli o artigo.
