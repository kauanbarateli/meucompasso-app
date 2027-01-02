# Capas no Mac local

A porta `capasDoMac()` de `@app/cliente/mac` implementa o `CatalogoDeCapas` da Biblioteca. Cada ação exige um gesto recente na janela ativa e a página principal local. A troca da restauração bloqueia as duas.

- `procurar({ title?, author?, isbn? })` exige título ou ISBN. Devolve até três `{ cover_id: number, title: string, author: string | null, year: number | null }`. A área acrescenta `preview` pela rota local. Em caso de recusa ou erro a área responde `indisponivel` e a capa ilustrada continua disponível.
- `guardar(cover_id)` só aceita uma prévia da última procura. Chamar ao escolher a capa, antes de registrar o identificador na obra. Guarda a miniatura cifrada no banco do Mac e na cópia de segurança, compartilhada por número no catálogo, independente da foto privada da obra. Sem prazo de limpeza automática.
- Os pedidos usam `{ contract: "ponte-mac/v1", type: "capasLocais", action: "procurar", input }` ou `{ contract: "ponte-mac/v1", type: "capasLocais", action: "guardar", cover_id }`. A confirmação nativa de guardar contém `true`. A rota `/api/v1/capas/{número}` lê só o banco ou a prévia em memória e nunca faz download.

Só o Swift consulta [a busca](https://openlibrary.org/dev/docs/api/search) de openlibrary.org e [a imagem](https://openlibrary.org/dev/docs/api/covers) de covers.openlibrary.org em HTTPS. Parâmetros variáveis limitados aos três campos bibliográficos e ao número de capa retornado. Sem cookies, credenciais, histórico ou endereço fornecido pela página. A imagem só pode redirecionar para a mesma imagem sem o parâmetro de ausência. O pedido leva o nome do app e a versão do cliente. Sem contato pessoal, respeita o [limite padrão](https://openlibrary.org/developers/api) de um pedido por segundo. Só a última pesquisa fica em memória para reuso por cinco minutos.

No máximo 128.000 bytes de JSON, 1.000.000 por imagem e 128.000 na miniatura redesenhada. Quatro segundos de espera por resposta, seis por recurso e janela de 16 segundos para iniciar e receber a sequência. O Mac não envia a foto privada nem as anotações.
