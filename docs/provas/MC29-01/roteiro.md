# MC29-01 — Roteiro da versão mínima do macOS

**Situação: não executado.** Falta um Mac M1 com o sistema candidato. Até lá, o macOS 13.3 é só a versão candidata do [PR-01](../PR-01/relatorio.md), medida num M5 com macOS 27.

Dois computadores:

- **Mac da prova:** o M1 antigo, no macOS 13.3 (ou o 13.x mais antigo que houver). Se o M1 estiver num sistema mais novo, anote qual: a versão comprovada passa a ser essa, e o mínimo do app sobe para ela. Voltar o sistema de um Mac apaga o disco; não faça isso num Mac com dados.
- **Mac de apoio:** um Mac recente, com o repositório, Xcode, Docker e Node. Ele compila o app e roda o serviço local. O M1 antigo não compila: o pacote pede Swift 6.

Só contas e dados sintéticos. O serviço local cria `a@exemplo.invalid` e `b@exemplo.invalid`, com a senha `senha-sintetica-local`.

## Preparação, no Mac de apoio

Tudo na raiz do repositório. São comandos pesados: passam pela fila.

1. Um serviço só deste roteiro, sem tocar em outra instalação:

   ```sh
   PORTA=3277 PORTA_DO_BANCO=3278 DESTINO="$HOME/roteiro-mc29" DADOS="$HOME/roteiro-mc29/dados" \
     bash apps/mac/scripts/instalar.sh
   ```

2. Duas versões do app, só com o endereço do serviço, para a entrada ser pelo navegador:

   ```sh
   mkdir -p dist/mac/roteiro
   echo '{"api":"http://127.0.0.1:3277"}' > dist/mac/roteiro/conta.json
   for v in "0.1.0 1" "0.2.0 2"; do set -- ${=v}
     bash apps/mac/scripts/construir.sh --conta dist/mac/roteiro/conta.json \
       --identificador br.organizacaopessoal.mac.roteiro.teste \
       --versao $1 --compilacao $2 --destino dist/mac/roteiro/$1
   done
   ```

   (`${=v}` é do zsh, o terminal padrão do macOS.)

3. Para cada uma: `bash apps/mac/scripts/empacotar.sh dist/mac/roteiro/<versão>/<nome>.app dist/mac/roteiro/<versão>.dmg`.
4. Passe as duas imagens ao M1 por pendrive ou AirDrop. O app tem assinatura local, sem Apple: se o macOS recusar por ser de origem desconhecida, abra com o botão direito → **Abrir**, ou libere em Ajustes do Sistema → Privacidade e Segurança. É uma exceção só para este arquivo de teste.
5. O M1 precisa alcançar o serviço como `127.0.0.1:3277`. No Mac de apoio, ligue Ajustes do Sistema → Geral → Compartilhamento → **Sessão Remota** só durante o roteiro. No M1, num Terminal que fica aberto:

   ```sh
   ssh -N -L 3277:127.0.0.1:3277 <usuário>@<mac-de-apoio>.local
   ```

   Se preferir não ligar a Sessão Remota, o roteiro espera um serviço de ensaio publicado, que ainda não existe.

## Parte 1 — Sistema abaixo do mínimo

Sem um Mac antigo, confira o mecanismo no Mac de apoio, numa cópia que se diz feita para um sistema que não existe:

```sh
cp -R dist/mac/roteiro/0.1.0/*.app /tmp/recusa.app
plutil -replace LSMinimumSystemVersion -string 99.0 /tmp/recusa.app/Contents/Info.plist
codesign --force --sign - /tmp/recusa.app && open /tmp/recusa.app
```

| Passo | Esperado | Passou? Texto visto |
|---|---|---|
| Abrir a cópia | o macOS recusa, com aviso que cita a versão pedida. Nada abre calado | |
| Abrir a imagem de disco | há `Requisitos.txt` dizendo macOS 13.3 ou mais novo e chip Apple | |
| Menu do app → Sobre | "Requer macOS 13.3 ou mais novo, em Mac com chip Apple." | |

Apague `/tmp/recusa.app` no fim. Se houver um Mac com sistema abaixo de 13.3, repita nele com o app original.

## Parte 2 — No M1 com o sistema mínimo

| # | Passo | Esperado | Passou? |
|---|---|---|---|
| 1 | **Instalar:** abrir `0.1.0.dmg` e arrastar o app para uma pasta `roteiro` | o app abre em "Entre na sua conta" | |
| 2 | **Entrar:** botão Entrar, e a conta A no navegador | volta ao app, no Painel; texto legível, sem pedaço cortado nem sem estilo | |
| 3 | **Preparar:** esperar o Painel mostrar as tarefas; abrir Tarefas, Hábitos, Notas e Agenda | cada tela abre, sem tela em branco nem erro | |
| 4 | Criar, editar e concluir uma tarefa | aparece igual no navegador do Mac de apoio | |
| 5 | **Reabrir sem rede:** ⌘Q, desligar o Wi-Fi, abrir | diz que está sem internet, mostra as tarefas e de quando são | |
| 6 | Sem rede: ler uma tarefa, criar outra e concluí-la | as três funcionam, e a janela mostra o que falta enviar | |
| 7 | Religar o Wi-Fi e o túnel | as mudanças chegam ao serviço, uma vez só | |
| 8 | **Trocar de conta:** menu do app → "Sair da conta…", entrar com a conta B | nada da conta A aparece, nem sem rede | |
| 9 | **Atualizar:** ⌘Q, trocar o app pelo do `0.2.0.dmg`, abrir | "Sobre" diz 0.2.0; com assinatura local pode aparecer "O acesso guardado não abriu" — Continuar, ou entrar de novo; os dados continuam | |
| 10 | Janela em 900 × 600 e em tela cheia | nada cortado nem sobreposto | |
| 11 | Tema Claro, Grafite e Igual ao sistema (Perfil → Aparência) | legível nos três | |
| 12 | Vidro: abaixo do macOS 26 | fundo sólido; não há o item de transparência em Visualizar | |
| 13 | Ajustes do Sistema → Acessibilidade → Tela: Reduzir transparência e Aumentar contraste | legível, fundo sólido | |

Anote no passo 3 toda tela que falhar: o WebKit desse sistema é o do Safari 16.4, e só o que aparece no código foi procurado.

## Parte 3 — Num Mac recente (macOS 26 ou posterior)

Passos 1 a 11 de novo, e o vidro nos três estados:

| Estado | Como | Esperado | Passou? |
|---|---|---|---|
| Vidro ligado | Visualizar → Transparência da barra do título marcado | vidro só na barra, texto legível sobre qualquer fundo de tela | |
| Vidro desligado | o mesmo item desmarcado | fundo sólido, na hora e depois de reabrir | |
| Transparência reduzida | Ajustes do Sistema → Acessibilidade → Tela → Reduzir transparência | fundo sólido, mesmo com o item marcado | |

## Parte 4 — Primeira tela em até 1 segundo, no M1

Volume: 10.000 tarefas na conta A. No Mac de apoio, com o `<projeto>` que está em `~/roteiro-mc29/dados/recibo.plist`:

```sh
docker exec -i <projeto>-banco-1 psql -U postgres -d app <<'SQL'
INSERT INTO tasks (owner_id, id, title, due_on, created_at, changed_at, changed_channel)
SELECT u.id, gen_random_uuid(), 'Tarefa de volume ' || lpad(n::text, 5, '0'),
       CASE WHEN n <= 3 THEN current_date - 2 END, now(), now(), 'roteiro'
FROM identity."user" u, generate_series(1, 10000) n
WHERE u.email = 'a@exemplo.invalid';
SQL
```

No M1, entre com a conta A, espere a carga terminar (as três tarefas atrasadas no Painel e a Lista completa), feche com ⌘Q e desligue o Wi-Fi.

**Medida no M1, sem instalar nada.** Grave a tela (⌘⇧5 → Gravar a Tela Inteira), clique no ícone do app e espere as tarefas. Feche e repita, dez vezes. No QuickTime, avance quadro a quadro (setas) e conte o tempo entre o clique e o primeiro quadro com as tarefas. Anote os dez.

**Medidor automático**, onde o Node do projeto rodar (ele pede um macOS mais novo que o 13.3; não medido neste aparelho). Usa o app de ensaio e um serviço de mentira, sem a preparação acima:

```sh
bash apps/mac/scripts/medir-primeira-tela.sh           # compila e mede
bash apps/mac/scripts/medir-primeira-tela.sh medir     # só mede, com dist/mac/medida copiado
```

Ele conta do início do processo até o texto da tarefa estar na página, não até o desenho na tela, e grava `dist/mac/provas/primeira-tela.json`. Falha se a pior abertura passar de 1 s. `TAREFAS` e `VEZES` mudam o volume e as repetições.

## Depois

No Mac de apoio: `bash apps/mac/scripts/remover.sh --apagar-dados` com as mesmas variáveis do passo 1, e desligue a Sessão Remota. No M1: "Sair da conta…", apagar a pasta `roteiro` e encerrar o túnel.

## Relatório

| | Mac da prova | Mac recente |
|---|---|---|
| Modelo (`sysctl -n hw.model`) e chip | | |
| Sistema (`sw_vers`) | | |
| Versão do WebKit (Safari → Sobre) | | |
| Parte 2: passos que falharam | | |
| Parte 3: vidro ligado / desligado / reduzida | não se aplica abaixo do 26 | |
| Primeira tela: mediana e pior, em segundos, com quantas tarefas | | |
| Método da medida (gravação ou medidor) | | |

**Decisão:** se tudo passar no 13.3, ele deixa de ser candidato. Se algo falhar e não valer consertar, o mínimo sobe para o sistema que passou: mude `sistemaMinimo` em `apps/mac/identidade.json`, a plataforma em `apps/mac/Package.swift`, o README e o `target` do Vite. `apps/mac/tests/requisitos.test.ts` acusa o que ficar diferente.

## Para o OP-05

Repetir as partes 2 e 3 com notas (criar, editar, buscar, abrir sem rede) e hábitos (marcar e desmarcar, sem rede e de volta), e a parte 4 com o volume desses dois.
