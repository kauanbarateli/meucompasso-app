# Imagem do topo do Painel

29/12/2026. Escrito com o ticket MS-05; os testes do projeto ainda não rodaram. Desde o [ADR 0148](0148-foto-trocada-e-apagada.md), enviar outra foto apaga a anterior.

## Decisão

- **Quatro escolhas, em lista fechada:** `gravura_1`, `gravura_2`, `sem_imagem` e `foto_propria` (`escolhasDoTopo`, em `modules/conta/dominio.ts`). Os códigos ficam gravados. Acrescentar, renomear ou tirar um pede migração e a mudança no domínio, no `CHECK` da tabela, em `RecebimentoDaCopia.swift`, em `RespostaDoContrato.swift` e nos rótulos da exportação (`modules/conta/servidor.ts`). Um Mac que não conhece um código recusa a página inteira da cópia: código novo só pode ser gravado depois que o app que o entende estiver instalado.
- **Só uma coluna nova**, `account_profiles.panel_cover_choice`. Nula é a de quem nunca escolheu: com foto, vale `foto_propria`; sem foto, `gravura_1`. A migração não muda nenhuma linha. A foto e o enquadramento continuam nas colunas de antes.
- **Trocar não apaga.** Gravura 1, gravura 2 e sem imagem mudam só a escolha. Voltar para a foto própria não pede novo envio.
- **Apagar é ação separada** (`apagarFotoDaCapa`): tira a referência, o enquadramento e os arquivos de todas as fotos do topo desta conta, inclusive as substituídas. Não tem volta; a tela pede confirmação antes. Se a foto era a escolhida, fica a gravura 1.
- **Foto própria depende dos arquivos no servidor.** Com eles desligados, `photo_available` vem falso, a tela não oferece a foto nem o envio, e o serviço recusa a escolha com `capa_indisponivel` (o mesmo quando não há foto pronta). As gravuras e “sem imagem” funcionam sem arquivos.
- **Muda o [ADR 0085](0085-imagem-do-painel.md) em dois pontos:** as imagens substituídas ficam até a exclusão da conta, mas agora também saem quando a pessoa apaga a foto; e `escolherCapa` deixa de receber a imagem do perfil, que os perfis do Painel ainda não guardam. Quando guardarem, ela entra antes da escolha da conta.

### Leitura

A consulta de antes, `capaDoPainel`, passa a responder:

| Campo | O que é |
|---|---|
| `id`, `version` | a conta e a versão do perfil |
| `choice` | a escolha em uso, já com o padrão de quem nunca escolheu |
| `cover` | o que aparece: a foto enquadrada quando a escolha é `foto_propria`; senão `image_id` nulo e foco no centro |
| `photo` | a foto guardada com o enquadramento, em uso ou não; nula se não há |
| `photo_available` | se a foto própria pode ser oferecida |

Quem lê usa `respostaDaCapa` (`@app/conta/contrato`), que também completa a resposta do serviço de antes. Para desenhar, `escolherCapa` (`@app/painel/dominio`) recebe `{choice, photo, photo_available}` e devolve `{escolha, foto}`: a foto só entra com `foto_propria`, foto guardada e arquivos ligados; faltando um dos dois, a escolha vira a gravura 1. A tela troca o código pela imagem.

### Gravação

Os comandos são só do aplicativo (site e Mac), com `conta.escrever`, sobre o registro `capaDoPainel`: `entity_id` é o identificador da conta e `observed_version`, a `version` lida. O conflito é por campo.

| Comando | `changes` | Efeito |
|---|---|---|
| `escolherCapaDoPainel` | `{"choice": {"seen", "next"}}` | muda a escolha; `seen` é a `choice` lida |
| `apagarFotoDaCapa` | `{"photo_id": {"seen", "next": null}}` | apaga a foto; `seen` é `photo.image_id`; repetido depois, conta como aplicado |
| `alterarCapaDoPainel` (o de antes) | `{"cover": {"seen", "next"}}` | foto nova ou novo enquadramento passa a `foto_propria`; `image_id` nulo (“restaurar a paisagem”) passa a `gravura_1` e guarda a foto. Se a escolha já era uma gravura ou sem imagem, o nulo não a muda |

Enviar foto continua como antes: o arquivo com a finalidade `capa_painel` e depois `alterarCapaDoPainel`. Quem escolhe “foto própria” sem ter foto vai para o envio, e não para `escolherCapaDoPainel`.

### Mac e sem internet

- A cópia leva um tipo novo, `capaDoPainel` (visão `sync_panel_cover`): escolha, identificador da foto e foco.
- Sem internet, trocar e apagar aparecem na hora, ficam na fila e saem depois. Recusadas porque outro aparelho andou antes, vale a da conta, sem pergunta em Envio deste Mac.
- Enviar foto nova ou reenquadrar pede internet; o que estiver na fila sai antes.
- A miniatura da foto guardada fica no Mac mesmo com outra imagem em uso, para voltar a ela sem internet.
- Sem internet, `photo_available` quer dizer “há foto guardada”.

### Exportar e excluir

A exportação leva o nome da escolha em uso, o enquadramento e o arquivo da foto. A exclusão da conta apaga a escolha junto do perfil e remove os arquivos do topo.

## Site e app em versões diferentes

- **Mac antigo, serviço novo:** a ponte do Mac descarta os campos que não conhece, e o app desenha o `cover`: com gravura 1, gravura 2 ou sem imagem, mostra a paisagem de antes; com foto própria, a foto. Ele não pede o tipo novo na cópia. “Restaurar paisagem original” nele grava a gravura 1 e deixa a foto guardada; enviar uma foto por ele passa a `foto_propria`. Com outra imagem em uso, ele apaga a miniatura que tinha e precisa de internet para baixar a foto de novo.
- **Aba do site aberta durante a publicação:** o código antigo recusa os campos novos. A faixa mostra a paisagem original e os Ajustes dizem que não foi possível carregar a imagem, até recarregar a página.
- **Mac novo, serviço antigo:** o serviço ignora o tipo novo e `respostaDaCapa` completa a resposta; quem não tem foto não vê a opção de enviar; os comandos novos são recusados.
- **Limite aceito:** um Mac recém-atualizado, sem internet e antes da primeira cópia nova, ainda mostra a miniatura guardada, mesmo que outra imagem tenha sido escolhida em outro aparelho.

## Privacidade versão 2

O mesmo texto do MS-03 e do MS-08 (`apps/web/legal/privacidade-2.ts`), aprovado em 29/12/2026. O que o MS-05 acrescentou:

- no inventário e na lista completa, a linha de `account_profiles`: “O nome de exibição, o nome que você prefere na saudação, as referências à foto e à imagem do Painel, qual imagem você escolheu para o topo do Painel, o foco da imagem e os atalhos pessoais.”;
- em “No aplicativo para Mac”: “Essa cópia guarda também a sua escolha do menu, qual imagem você escolheu para o topo do Painel e, se você colocar ali uma foto sua, o enquadramento e uma miniatura dela (mesmo enquanto outra imagem estiver em uso), além das escolhas do personagem de Hábitos. A chave fica no Chaveiro do Mac.”

A segunda frase substitui a proposta no [ADR 0142](0142-preferencia-de-menu-da-conta.md): o Mac guarda a miniatura da foto também enquanto outra imagem está em uso.

## Ameaça, motivo e limite

- **Imagem de outra pessoa.** Leitura e gravação filtram pela conta e passam pela regra por linha do banco; a visão da cópia usa a permissão de quem lê. Para usar uma foto, o serviço confere o dono, a finalidade e se o arquivo está pronto.
- **Código inventado.** O contrato recusa, o banco confere a lista e o Mac não guarda código que não conhece.
- **Perder a foto sem querer.** Só `apagarFotoDaCapa` apaga, e um pedido sobre uma foto que já mudou vira conflito.
- **Quem entra por fora.** Os comandos são só do aplicativo: um agente conectado não os alcança.

## O que se perde

- Apagar a foto não tem volta.
- O Mac antigo não distingue gravura 1, gravura 2 e sem imagem.
- Depois de atualizar, cada Mac baixa a cópia inteira uma vez, porque passa a pedir um tipo novo.
- Uma mudança feita sem internet e recusada depois se perde: vale a da conta.
