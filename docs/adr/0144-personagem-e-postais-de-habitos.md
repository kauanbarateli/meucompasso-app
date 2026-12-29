# Personagem e postais de Hábitos

29/12/2026. Escrito com o ticket MS-08; as provas ainda não rodaram.

## Decisão

- **Linha própria** (`habit_characters`), uma por conta, com versão própria. A linha nasce quando a pessoa salva; antes disso vale o padrão do código, na versão 1.
- **Listas fechadas.** Campos de rede e de banco em inglês, valores em português. Os códigos ficam gravados: acrescentar, renomear ou tirar um pede migração e a mudança nas cópias da lista (`modules/habitos/dominio.ts`, o `CHECK` da tabela, `RecebimentoDaCopia.swift` e `RespostaDoContrato.swift`) e nos rótulos da exportação (`modules/habitos/servidor.ts`). Um Mac com a lista antiga não aceita o código novo.

| Campo | O que é | Valores |
|---|---|---|
| `haircut` | o corte | `ondas`, `cachos`, `curto`, `longo` |
| `hair_color` | a cor do cabelo | `preto`, `castanho`, `ruivo`, `prata` |
| `glasses` | os óculos | `sem`, `redondos`, `retos` |
| `tone` | a cor da pele do desenho | `tom_1`, `tom_2`, `tom_3`, `tom_4` |
| `shirt` | a camiseta | `preta`, `anil`, `terracota`, `verde` |
| `visible` | mostrar o personagem e os postais | ligado ou desligado |

- **O tom é cor do desenho.** O código é neutro, sem nome de raça ou origem, e o serviço não infere nada dele. Os nomes que a exportação mostra são os do protótipo da tela: Papel, Pêssego, Caramelo e Cacau.
- **Padrão:** ondas, preto, óculos redondos, `tom_1`, camiseta preta e mostrando.
- **Ocultar** muda só `visible`. Nada se apaga.
- **Caminho comum.** A consulta `personagemDeHabitos` e o comando `mudarPersonagemDeHabitos` (registro `personagem_de_habitos`, com o identificador da conta) são só do aplicativo, com `habitos.ler` e `habitos.escrever`. O conflito é por campo: aparelhos que mudam campos diferentes gravam os dois. Se um campo do pedido mudou em outro aparelho para outro valor, o pedido inteiro é recusado.
- **O postal não se guarda.** `diaDoPostal`, ao lado de `sequencia` em `dominio.ts`, anda pelas semanas do hábito com `montarSemana`. É um por hábito, com o dia da marca que completou a meta da quarta semana seguida. `montarRotina` entrega `postais` na mesma rotina que a tela já monta: não há tabela, consulta nem campo de rede novos.
  - Corrigir um registro tira, devolve ou muda o dia. Quebrar a sequência depois não tira o postal. A semana pausada não soma nem quebra.
  - O dia contado pelo estudo ([ADR 0133](0133-estudo-que-conta-no-habito.md)) vale como o marcado à mão, uma vez por dia. O hábito arquivado ou pausado mantém o postal.
  - Na troca de fuso para o oeste, a marca de um dia que ali ainda não chegou continua contando.
- **Mac.** A cópia leva a escolha, e a conta que nunca salvou usa o padrão. Sem internet a mudança aparece na hora, fica na fila e sai depois. Recusada porque outro aparelho andou antes, vale a da conta, sem pergunta em Envio deste Mac, como o menu ([ADR 0142](0142-preferencia-de-menu-da-conta.md)). Os postais saem das marcas da cópia, com as que estão na fila.
- **Excluir a conta.** A linha sai junto com a da conta, em cascata. Ela não entra no `excluirDoTitular` de Hábitos: o papel da pessoa não apaga nessa tabela.
- **Cópia dos dados.** A seção "Personagem de Hábitos" leva a escolha com os nomes das opções. Quem nunca salvou não tem nada ali.

## Privacidade versão 2

Entra no mesmo texto do [ADR 0142](0142-preferencia-de-menu-da-conta.md), com o texto que ele propôs e uma troca: “o tom de pele” virou “a cor da pele do desenho”.

- em “Seus hábitos”: “Se você montar o personagem de Hábitos, guardamos também o cabelo, os óculos, a cor da pele do desenho e a camiseta, só para desenhá-lo, e se ele e os postais aparecem.”
- no inventário e na lista completa: “O corte e a cor do cabelo, os óculos, a cor da pele do desenho e a camiseta do personagem de Hábitos, e se o personagem e os postais aparecem.” Para “Desenhar o personagem como você escolheu, e só para isso.”, “Enquanto a conta existir.”;
- em “No aplicativo para Mac”: “Essa cópia guarda também a sua escolha do menu, uma miniatura da imagem que você colocar no topo do Painel e as escolhas do personagem de Hábitos.” Quando o MS-05 entrar, vale a frase do ADR 0142: “Essa cópia guarda também a sua escolha do menu, qual imagem você escolheu para o topo do Painel (com uma miniatura dela quando a imagem é sua) e as escolhas do personagem de Hábitos.”

**Decidido pelo responsável em 29/12/2026:** sem consentimento à parte. A cor da pele do desenho pode ser lida como indicação de origem racial ou étnica, que a LGPD trata como dado sensível. Por isso se guarda só um código neutro do desenho, depois que a pessoa salva, e nada se deduz dele. Isto não é parecer jurídico.

## Ameaça, motivo e limite

- **Personagem de outra pessoa.** Toda leitura e gravação filtra pelo titular, o banco repete o filtro por política e o identificador alheio responde "não encontrado".
- **Código inventado.** O contrato recusa antes de gravar, o banco confere as listas e o Mac não guarda código que não conhece.
- **Outro cliente.** A consulta e o comando são só do aplicativo, como os do menu. Os postais saem das marcas, que um cliente com `habitos.ler` já lê.

## O que se perde

- A gravação feita sem internet e recusada depois perde todos os campos daquele pedido, também os que não bateram.
- Mudar a meta na semana que fecharia o postal pode tirá-lo, devolvê-lo ou adiantá-lo.
- Corrigir um registro antigo pode tirar um postal que a pessoa já viu.
- Um app do Mac mais antigo não conhece o personagem nem os postais.
- Depois de atualizar, cada Mac baixa a cópia inteira uma vez, porque passa a pedir um tipo novo.
