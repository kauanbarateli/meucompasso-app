# Capas de livros e leitura em andamento

30/12/2026. Escrito com o ticket MS-33. As provas ficam no registro da entrega.

O livro cadastrado só tinha a capa ilustrada, e o tempo de leitura era digitado depois. O responsável quer a capa do livro e um cronômetro que vire registro ao terminar.

## Decisão

### Capa

- **A procura é do servidor.** A consulta `procurarCapas` manda à Open Library só título, autor ou ISBN. O pedido leva o nome do app e o e-mail de contato que ela pede, e nada da pessoa, da conta nem do aparelho.
- **Guarda-se o número da capa** (`works.cover_id`), não o endereço nem a imagem. A imagem passa por `/api/v1/capas/{número}`, com sessão: o navegador não fala com a Open Library, e a política de conteúdo do site não muda.
- **O endereço vai pronto na leitura do livro** (`capa`), na Biblioteca e no Painel, sem consulta por livro. Sem número, vale a capa ilustrada.
- **A busca nasce desligada.** Só liga com `BUSCA_DE_CAPAS=ligada` e `OPEN_LIBRARY_CONTATO` no ambiente, depois que a versão 3 da política de privacidade for aprovada. Desligada, nada sai do servidor. O e-mail fica no ambiente porque o repositório é público. A publicação ainda não leva os dois nomes ao serviço: entram em `infra/publicacao/alvo.ts` quando for ligar.
- **Fora do ar não atrapalha.** A procura responde "indisponível", a imagem responde 503 e a tela volta à ilustrada. Cadastrar e ler não dependem dela.

### Leitura em andamento

- **Fica na linha do livro** (`works.reading_session`), uma por pessoa: começar toma a trava forte da conta, e dois aparelhos começando juntos entram em fila. Um índice único não entra em tabela que já existe. Não há tabela nova: é estado de passagem, que some quando a leitura termina ou é descartada.
- **O tempo é do relógio do serviço.** Guarda-se o que já foi contado e a hora do último toque. Fechar o app não para nem zera; abrir de novo mostra o mesmo cronômetro.
- **O fim cria um registro de leitura comum**, com o mesmo identificador da sessão, pelo comando que já existia e na mesma transação. Página recusada deixa a leitura aberta. Repetir o envio devolve o mesmo recibo, sem segundo registro.
- **Os minutos podem ser corrigidos no fim.** Sem correção, vale o cronômetro arredondado, no mínimo 1.
- **`at`** é a hora em que a pessoa tocou, para o pedido que só sai depois. Não passa do presente, não volta antes do último toque e, no começo, volta no máximo 24 horas.
- **Sem junção por campo.** Quem pausa ou termina olhando uma versão antiga recebe `versao_antiga` e lê de novo.
- **Excluir o livro descarta a leitura dele.**

## Compatibilidade

- A migração só acrescenta duas colunas opcionais e um `CHECK` em cada uma, em duas etapas (`NOT VALID` e `VALIDATE`). A versão no ar grava livro sem citar as colunas e continua valendo.
- A versão no ar exclui livro sem limpar a leitura em andamento dele. A sessão de livro excluído não aparece, e começar outra leitura a retira.
- Os campos novos das respostas são opcionais, e o app do Mac já instalado os ignora. `busca_de_capas` só vem quando a busca está ligada.
- Os comandos e as consultas da sessão e da procura são só do aplicativo: não entram nos conectores nem na integração.

## Ameaça, motivo e limite

- **Ameaça:** o que sai para a Open Library identificar a pessoa. **Motivo:** a entrada aceita só os três campos, e o conector monta o endereço apenas com eles. **Limite:** o que a pessoa escrever no título ou no autor vai como está.
- **Ameaça:** a rota da imagem virar passagem para outro endereço. **Motivo:** aceita só um número, o destino é fixo e a rota exige sessão e aceite. **Limite:** cada imagem não guardada pelo navegador custa um pedido do servidor à Open Library, que limita a taxa.
- **Ameaça:** tempo perdido ou contado duas vezes. **Motivo:** o servidor conta, o fim é uma transação só e o envio repetido tem o mesmo identificador. **Limite:** quem esquece o cronômetro ligado soma o tempo todo até terminar; por isso os minutos são editáveis.

## O que se perde

- No app do Mac a página é local e a política de conteúdo só aceita imagem dela mesma. Por isso o app atende `/api/v1/capas/{número}` dentro do pacote e busca a imagem com o acesso do aparelho (MS-46); a política não muda. Não há cópia para sem internet, e até a tela ligar ao sinal `__capaRealNoMac` (MS-49) fica a ilustrada.
- Sem internet não há leitura em andamento: a cópia do Mac não a leva.
- Se a Open Library retirar ou trocar uma capa, o número guardado passa a mostrar a ilustrada ou a nova.
- Voltar o serviço à versão anterior esconde capas e a leitura em andamento. As colunas ficam, e tudo volta com a versão nova.
- A busca por ISBN usa `q=isbn:` da pesquisa da Open Library e só foi provada contra o simulador.
