# Voltar

```sh
node infra/publicacao/voltar.ts --alvo producao --confirmar producao --hospedagem local
```

As mesmas variáveis de [publicar](publicar.md).

- Volta à **imediatamente anterior**, uma vez só, como no plano gratuito da [Vercel](https://vercel.com/docs/instant-rollback) (lido em 25/12/2026).
- **O banco não volta.** As migrações são aditivas, e o código anterior convive com o esquema novo.
- O comando termina conferindo a saúde. Se ela falhar, veja [saúde falhando](saude.md).
- Depois, corrija e publique uma versão nova. Publicar de novo a defeituosa repete o problema.

Dado perdido ou estragado não se resolve aqui: é recuperação do banco.

## A versão que você mandou tirar

Quem roda `voltar` está recusando a versão que atende, e isso fica anotado no banco do ambiente, mesmo que a troca não aconteça. Daí em diante, naquele ambiente:

- a aprovação dela é retirada **antes** de a troca ser pedida, e o ambiente seguinte não a aceita. Se a retirada falhar, o comando troca assim mesmo e termina dizendo que ela continua aprovada e que a produção não deve ser publicada;
- `consertar` não a aprova, e nenhuma pendência é apagada com ela no ar;
- publicar essa mesma versão é recusado: publique uma correção.

Há duas saídas. Rodar `voltar` de novo, que a tira do ar. Ou, se você quer mesmo ficar com ela, dizer o nome exato, o mesmo de 12 caracteres que o comando mostra:

```sh
node infra/publicacao/consertar.ts --alvo producao --confirmar producao --hospedagem local --liberar-versao 0123456789ab
```

A saída e o registro dizem que foi por confirmação. Ela não pula o ensaio: em ambiente que depende de outro, a versão ainda precisa de prova, ou estar no ar e aprovada no anterior.

Se o retorno é recusado (não há versão anterior, ou o plano gratuito não desce mais um degrau) e a correção precisa entrar, confirme a versão com esse parâmetro e publique a correção em seguida.

Se uma troca de versão ficou pela metade (a máquina parou no meio, o disco encheu), o comando primeiro põe no ar o que está registrado, diz isso e para aí. Rodar `voltar` de novo desce um degrau.

Depois de voltar, o comando aprova a versão que voltou, se ela passa na saúde e tem prova. Em ambiente que depende de outro, se a implantação para a qual se voltou nunca foi aprovada ali nem está aprovada e no ar no anterior, a troca acontece assim mesmo, porque sair da versão ruim é urgente, mas ela não é aprovada: a pendência fica e a mensagem diz o que fazer. `voltar` roda mesmo com pendência, e mesmo sem o banco: é o comando da emergência. Sem o banco, ou se ele falhar no meio, ele avisa: a ordem de tirar a versão pode não ter sido anotada. Quando o banco voltar, rode `voltar` de novo se a troca não aconteceu, e depois `consertar`. Se a troca aconteceu, o comando seguinte lê na hospedagem que o retorno saiu daquela versão e a anota sozinho. Nesse caso não rode `voltar` de novo, que desceria outro degrau: rode `consertar`.

## Publicação indeterminada

Antes de mexer em qualquer coisa fora do banco, publicar e voltar anotam uma pendência: o que pretendem e o que havia antes. Ela só é apagada com prova, lida na hora, de que:

1. se sabe qual versão está no ar;
2. a implantação que atende está aprovada e responde saudável pelo endereço do ambiente, ou não há nada no ar e o endereço não responde;
3. nenhuma versão recusada continuou aprovada;
4. não há troca de versão em andamento na hospedagem, nem pedido nosso que ainda possa acontecer;
5. a versão no ar não é uma que alguém mandou tirar.

Faltando uma, a pendência fica, publicar recusa e a mensagem diz o que falta. Para resolver:

```sh
node infra/publicacao/consertar.ts --alvo ensaio --confirmar ensaio --hospedagem vercel
```

Ele faz o que dá para fazer com segurança: aprova o que está no ar pela mesma regra de publicar e de voltar, tira do endereço a primeira publicação que não se prova, retira aprovação que sobrou e apaga a pendência se as cinco provas valerem. Em ambiente que depende de outro, só aprova a implantação que já tinha sido aprovada ali, ou a versão que está no ar e aprovada no anterior. Publicação nova cuja promoção ficou sem resposta não tem prova: publique a versão no ambiente anterior e rode `consertar`, ou rode `voltar`.

| Se disser | O que fazer |
|---|---|
| `ainda pode terminar: espere mais N minutos` | o pedido nomeado pode ainda acontecer. Espere e rode de novo |
| `há uma troca em andamento` | **olhe o painel da hospedagem**: enquanto ela disser que está trocando, o comando não libera, por mais tempo que passe. Se ficou presa lá, um `voltar` faz um pedido novo |
| `uma anotação que não dá para ler` | rode `consertar`: ele exige as mesmas cinco provas |
| `não passa na saúde` | veja [saúde falhando](saude.md), ou rode `voltar`. A conferência também recusa quando o domínio responde por outra implantação: olhe o painel |
| `atende sem aprovação` | rode `consertar`; se a saúde falhar, `voltar` |
| `continua aprovada: não publique na produção` | rode `consertar` depois do prazo, e confira que ele libera |
| `continua aprovada sem atender` | a hospedagem não deixou retirar a aprovação: rode de novo, ou retire no painel |
| `o endereço ainda responde` | retire o domínio no painel e rode de novo |
| `foi mandada sair do ar` | rode `voltar` de novo, ou confirme com `--liberar-versao` |
| `não passou no ambiente anterior` | rode `voltar`; ou publique a versão primeiro no ambiente anterior e rode `consertar` de novo |
| `Não dá para saber` | a hospedagem não respondeu direito: espere, ou olhe no painel |

Cada pedido é resolvido por si. Ele termina quando a troca é vista no domínio, ou quando a hospedagem mostra o registro dele, novo, do mesmo tipo, para a mesma versão e já final. O fim de um retorno não encerra a promoção que ficou para trás, e um registro que serve a dois pedidos iguais não encerra nenhum, e a pendência só sai quando o prazo do último vencer. Quando não dá para identificar, porque outro pedido entrou por cima, sobra o prazo de 15 minutos, contado no relógio do banco (sem banco, pelo tempo decorrido na execução), e depois dele uma leitura nova. O prazo existe porque a Vercel [não documenta](https://vercel.com/docs/instant-rollback) quanto uma troca pode demorar (lido em 26/12/2026).

## Na Vercel

O mesmo comando, com `--hospedagem vercel` e as [variáveis de publicar](publicar.md). "Anterior" é a publicação que atendia quando a atual entrou, anotada nos metadados dela. Se a atual é a mesma versão publicada de novo, voltar leva à publicação anterior dessa versão, com as variáveis que ela tinha: para pôr no ar uma versão mais antiga, publique com `--versao`. Um segundo retorno seguido é recusado pelo plano gratuito.

Na hospedagem local vale o mesmo: o anterior é a implantação que a atual substituiu. Religar um servidor que caiu, com configuração diferente, é uma implantação nova, sem a aprovação de antes.

Não há troca pela metade a consertar no disco: promover e voltar são pedidos à Vercel, que podem terminar depois de o comando desistir. É o caso do prazo acima.
