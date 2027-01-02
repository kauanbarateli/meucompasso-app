# `@app/painel`

Mostra os blocos que as cascas registram, com perfis de apresentação por conta. Não conhece os módulos nem altera seus dados.

| Porta | Promete |
|---|---|
| `dominio.ts` | saudação e data no fuso, perfis, ordem e visibilidade dos blocos |
| `contrato.ts` | formato validado do estado dos perfis |
| `servidor.ts` | leitura, comando, cópia, exportação e exclusão dos perfis |
| `local.ts` | `montarAreaDoPainel()`, a área do app local do Mac (`perfisDoPainel`, `mudarPainel`), e o catálogo e a leitura dos perfis na cópia do app do serviço |
| `interface.tsx` | `Painel`, `Estrutura` e os formatos de registro de telas, blocos e seções de Ajustes |

As regras puras de perfis preservam a ordem e as escolhas de blocos ausentes; blocos novos entram como opção oculta. A seleção e as alterações seguem o comando e o diário; no Mac, a fila cifrada conserva o pedido sem rede.

Sem seleção salva, o Painel abre no desenho novo. Reordenar ou ocultar blocos mantém esse desenho. A largura é automática. A escolha de largura e os perfis com nome próprio continuam em colunas.

Em **Personalizar**, **Usar o desenho novo** mostra a ordem dos blocos, sem montá-los. Cancelar não grava. Confirmar copia a arrumação atual para o perfil reservado `01990000-0000-7000-8000-000000000003`, inclusive os blocos ocultos. A cópia ocupa uma das 50 vagas e fica fora da lista. Uma nova confirmação substitui apenas essa cópia. **Voltar à minha arrumação** seleciona o perfil anterior ou abre a lista se ele sumiu.

O estado continua com `selected` e `profiles`. Só os padrões da cópia recebem a referência oculta `voltar:<id>`. A versão anterior lê a cópia como um perfil em colunas. A versão nova reconhece o identificador mesmo se a anterior mudar seu nome ou restaurar os padrões.

Testar com os roteiros de perfis, abertura e espera de `@app/web`.

Um bloco, seção de Ajustes ou tela que falha ao desenhar não derruba os demais; a nova tentativa de um bloco ou seção relê somente as consultas que ele usou. O registro informa obrigatoriamente o acompanhamento de sua leitura: o Painel avisa quando a leitura demora. Apenas na cópia sem internet do Mac mostra “Dados de” com a hora da cópia no fuso da conta.

Cada registro informa `acompanhamento: { consulta, useLeitura }` e `lugar: { coluna: "larga" | "estreita", ordem }`, com ordem inteira positiva. A montagem recusa dados ausentes ou inválidos e dois blocos no mesmo lugar. As colunas usam até 652 e 486 px; abaixo de 1000 px, os blocos seguem a ordem inicial em uma coluna. O lugar é a disposição inicial; perfis já gravados conservam a ordem escolhida. A casca pode fornecer a janela de Tarefas para abri-la pelo título do bloco.

Em Ajustes, a casca reúne as seções em `SECOES`. Cada `SecaoDeAjustes` declara `id`, `modulo`, `titulo`, `icone`, `endereco` (em `/ajustes/`), `lugar: { coluna, ordem }`, `precisaDeInternet` e o componente `Secao`. Use um título de seção no componente para receber o foco ao abrir pelo endereço. Na coluna estreita ficam perfil, links, segurança, menu, assistente, agentes e suporte. A larga começa por Aparência e Avisos, seguidos de conexões, dispositivos, Timbro, atalhos, áreas e opções de dados da conta. A estrutura aceita `semInternet` da casca e mostra um estado próprio nas seções que precisam de rede.

Seu dia reúne as origens declaradas pelas cascas e escolhe até três registros distintos no fuso da conta.

O cabeçalho recebe a imagem privada e o foco pela casca, sem conhecer a conta. O enquadramento acompanha a largura, e o véu usa um limite conservador dos pixels exibidos para manter o contraste dos textos em ambos os temas.

No menu estreito, a tela atual acompanha mudanças de largura até a pessoa interagir com o menu. Depois, a posição escolhida é preservada; o foco por teclado continua revelando o item focado. Mudar de tela reinicia o ajuste automático.

A personalização do perfil pergunta antes de descartar alterações, inclusive ao voltar pelo navegador; a janela só de escolha fecha diretamente.
