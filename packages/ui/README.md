# Interface

Componentes e tokens compartilhados pelas cascas web e local. A porta é `@app/ui`; os estilos entram por `@app/ui/estilos.css`. Os componentes recebem dados, ações e a porta de navegação de quem os monta, sem depender do Next.js. Cor, fonte e fundo de base também funcionam fora da vitrine. O tema usa `data-mc-theme` no HTML; sem escolha, acompanha o sistema. A abertura sem lampejo depende do armazenamento de preferência e ainda não foi medida. Os atributos `data-mc-sem-transparencia` e `data-mc-reduzir-movimento` preparam a aplicação da escolha; a redução do sistema continua valendo.

Enquanto a DM Sans chega, a interface usa Arial ou Liberation Sans com métricas ajustadas para reduzir deslocamentos; se nenhuma estiver disponível, usa a fonte do sistema. A troca definitiva é conferida no roteiro de primeira pintura.

Os tokens, a fonte DM Sans e as licenças foram adaptados de Horizonte 05, `Tokens.json`, `Horizonte.css` e `Licencas.txt`. Lucide usa a versão exata declarada no pacote; os avisos das dependências estão em `LICENCAS.txt`.

Os tokens `--mc-type-apresentacao*` (título e frase de abertura) não vêm do Figma e são só da página pública; no celular ela usa `--mc-type-painel`.

`ProvedorDaAcaoDoCabecalho` recebe da casca uma ação compartilhada; `AcaoDoCabecalho` a coloca ao lado das ações da tela sem criar relação entre módulos.

`Icone` é o único lugar dos desenhos: o nome é em português e diz o que o desenho é (`alvo`, `capelo`, `circulo-tracejado`). Desenho novo entra no mapa dele, sem importar `lucide-react` fora daqui.

O recorte de imagem em `@app/ui/recorte-de-imagem` compartilha a geometria entre a prévia nativa e as seleções web de foto e capa. A prévia nativa recebe miniatura e proporção e entrega apenas coordenadas; a tela dona descarta a seleção nativa ao cancelar ou desmontar. A foto mantém a saída quadrada, e a capa mantém o arquivo e o ponto de foco.

Testes rápidos: `pnpm vitest run packages/ui/tests`. O roteiro de navegador roda à parte, após `pnpm --filter @app/web vitrine:next:build` e `pnpm --filter @app/web vitrine:build`: `pnpm --filter @app/web vitrine:testar`. Execute as etapas pesadas pela fila da máquina, com um navegador e um trabalhador.


A origem é de onde a tarefa é; o vínculo é o serviço ligado a ela.

Exemplo de lista controlada:

```tsx
<Lista><ItemLista titulo="Tarefa" origem="Pessoal" detalhe="Hoje" concluida={concluida} onConcluir={setConcluida} onSelecionar={abrir} /></Lista>
```

Exemplo de janela nomeada, com retorno alternativo se a origem desaparecer:

```tsx
<Dialogo aria-label="Nova tarefa" ref={dialogo} acionador={acionador} focoAlternativoRef={retorno}>
  <DialogoCabecalho><h2>Nova tarefa</h2></DialogoCabecalho>
  <DialogoCorpo><Campo id="titulo" rotulo="Título" /></DialogoCorpo>
  <DialogoRodape><Botao onClick={salvar}>Salvar</Botao></DialogoRodape>
</Dialogo>
```

Se o gesto monta a janela, passe o `currentTarget` do evento como `acionador`. Passe `null` para devolver o foco diretamente ao alternativo. Para fechar, chame `close()` e desmonte em `onClose`, depois de o diálogo devolver o foco.

`focoInicialRef` permite escolher outro foco inicial. Ele vale só no momento da abertura: se a página estava coberta e o foco não pôde entrar, o primeiro foco seguinte é o que a pessoa escolher. Para seleção diretamente sobre Janela, use `superficie="janela"`; sobre Painel, o padrão.

`AreaDeTexto` oferece rótulo, erro e controle multilinha com a mesma aparência de `Campo`; o conteúdo continua sob controle de quem a usa.

Para uma escolha dentro do texto, use `<CampoEscolha id="prazo" rotulo="Prazo" variante="linha">…</CampoEscolha>`: a tipografia é herdada e o rótulo fica disponível ao leitor de tela.

`<Radio name="formato" rotulo="Editável" …>` é a escolha única, com o desenho da caixa de marcar em círculo; agrupe com `Grupo` e `legend`, preservando a desativação nativa dos campos. `Selecao` aceita `conteudo` quando o rótulo inclui links, mantendo `rotulo` textual para a caixa isolada. Para texto de várias linhas, use `AreaDeTexto`.

Componentes não definem margem externa; a tela é responsável pelo espaçamento entre eles.

No WebKit do macOS 13.3, sem `field-sizing`, a escolha em linha conserva a largura da opção mais longa.

`useCliqueAntesDaCarga` guarda o clique dado no botão ou na caixa que o serviço desenhou antes de o código chegar: o controle sai em espera (`aria-busy`; no botão, com aparência só se demorar), o trecho que vai no HTML da página com conta anota o clique, e a peça o repete uma vez quando o controle liga. Entre os botões vale o último, e escolher outro botão ou link desiste dele. A caixa gira desde o clique e guarda a marcação pedida, sem desistir por cliques noutro lugar; se já estiver como foi pedido, nada é enviado. `ItemLista` recebe a chave em `chaveAntesDaCarga`. Fora dessa página o clique anterior à carga não é guardado. Guarda só as chaves e a marcação, em memória.

`useAdotarCampo` lê uma vez, antes da pintura, o valor ou a marcação já presentes em um controle referenciado e os entrega ao estado da tela. Ameaça: perder uma edição ou restauração feita antes de a interface ficar viva. Motivo: o estado inicial do React pode não refletir o DOM. Limite: o aceite de textos exige gesto da pessoa e não pode adotar uma marca restaurada; a tela deve tratá-lo separadamente. A peça não armazena nem registra valores.

`@app/ui/selecao-multipla` mantém a seleção por identificador e oferece intervalo na ordem recebida, navegação por setas e Escape. Num botão, Espaço e Enter fazem o que fazem em qualquer botão. A seleção por teclado fica na caixa, com Espaço, e no botão com Control e Espaço; Shift com Espaço ou com setas estende o intervalo. No Mac, Command com Espaço é do Spotlight e não chega à página. `@app/ui/menu-de-contexto` abre por ponteiro, tecla de menu ou Shift+F10 e devolve o foco. As telas fornecem as ações e também as oferecem fora do menu. `@app/ui/confirmar-exclusao` mostra a quantidade antes de confirmar.
