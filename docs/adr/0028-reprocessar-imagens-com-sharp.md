# Reprocessar imagens com sharp

**Confirmada.** O serviço recebe imagens de origem não confiável, que podem esconder localização ou descomprimir até ocupar a memória disponível. Ele confere o cabeçalho antes de decodificar, limita o envio a 10 MB, a imagem a 50 milhões de pixels e cada lado de entrada a 16.384 pixels, admite um processamento por processo e regrava a imagem sem metadados. O lado maior da cópia é de até 4096 pixels; a finalidade pode reduzir esse limite. O decodificador usa leitura sequencial, um fio, cache desligado e falha ao encontrar aviso.

Usamos `sharp` 0.35.6, já trazido pelo Next, como dependência direta do servidor. A licença do sharp é Apache-2.0. A libvips distribuída junto é uma biblioteca separada, sem modificações, sob LGPL-3.0 ou posterior: o responsável aceita essa exceção à regra de bibliotecas permissivas. Os pacotes binários também incluem componentes de terceiros com outras licenças; o README de cada pacote `@img/sharp-libvips-*` lista seus avisos e fontes. Ao distribuir esses componentes, conservar seus avisos e cumprir as condições aplicáveis, inclusive disponibilização da licença e os meios de substituir a biblioteca quando exigidos. Consultar os avisos da plataforma distribuída; não presumir que uma lista de outra plataforma seja completa.

O limite de memória é medido, não garantido para todo arquivo ou ambiente. A conversão não detecta informação escondida nos próprios pixels. Uma origem distinta com `nosniff` continua necessária para entregar os bytes.

## Limite de memória e medições

Além do limite por lado, o cabeçalho calcula largura × altura × quatro canais × bytes por amostra. Quatro canais são uma reserva conservadora: paleta ou tons de cinza podem ser expandidos. O teto é 200.000.000 bytes quando a entrada pode ser lida em sequência; PNG entrelaçado ou de 16 bits e todos os JPEGs que não sejam comuns de 8 bits com uma única varredura contendo todos os canais têm teto de 64 MiB, pois podem precisar da imagem inteira. Textos, perfis e outros metadados PNG têm limite acumulado de 1 MiB depois de descomprimidos, conferido antes de chamar o decodificador; é possível remover metadados para reenviar. A recusa também orienta a reduzir dimensões ou profundidade de cor. Essas margens reduzem os formatos grandes aceitos, mesmo abaixo de 50 megapixels.

Medições em processos separados, com dados sintéticos, um fio e sem cache, no macOS arm64. O pico é o RSS máximo do processo, em KiB; os números variam conforme o arquivo e o ambiente.

| Entrada | Bytes abertos calculados | Resultado | Pico (KiB) |
|---|---:|---|---:|
| PNG RGBA 8 bits, 16.384 × 3.051, orientação 6 | 199.950.336 | Aceita | 298.832 |
| PNG RGBA 8 bits, 4.096 × 4.096, entrelaçado, orientação 6 | 67.108.864 | Aceita | 221.552 |
| PNG RGBA 16 bits, 8.192 × 1.024, entrelaçado, orientação 6 | 67.108.864 | Aceita | 231.264 |
| JPEG progressivo 4:4:4, 4.096 × 4.096, orientação 6 | 67.108.864 | Aceita | 277.648 |
| PNG RGBA 16 bits, 16.384 × 1.024, entrelaçado, orientação 6 | 134.217.728 | Recusada antes de decodificar | 88.896 |
| JPEG progressivo 4:4:4, 16.384 × 3.051, orientação 6 | 199.950.336 | Recusada antes de decodificar | 89.360 |
| PNG RGB, 5.000.000 × 10 | 200.000.000 | Recusada pelo lado antes de decodificar | 88.864 |
| PNG RGBA 16 bits, 16.384 × 3.051, entrelaçado, orientação 6 | 399.900.672 | Recusada antes de decodificar | 94.912 |
| PNG de 1 × 1 com 200 MB de textos comprimidos | 4 | Recusada pelos metadados antes de decodificar | 96.816 |

Antes do teto de bytes abertos, o PNG de 16 bits com lado de 16.384 foi aceito e chegou a 381.552 KiB. Antes do teto de metadados, o PNG de um pixel chegou a 883.744 KiB. Os novos tetos impedem esses processamentos e mantêm margem nos casos medidos; as medições não são uma garantia para todos os ambientes ou conteúdos possíveis.


## Saneamento e limite de segmentos JPEG

Antes do `sharp`, uma leitura linear confere os marcadores e reúne posições dos trechos necessários, copiados em um único arquivo limpo. Descarta comentários, XMP, miniaturas, cauda e outros metadados; conserva quadro, tabelas, varreduras, reinícios, identificação JFIF e Adobe, perfil ICC (até 1 MiB) e somente a orientação extraída do EXIF. Blocos de metadados repetidos não são entregues ao decodificador. O resultado final é novamente codificado sem metadados. As dimensões e a quantidade de canais são conferidas antes da decodificação.

O limite é de 512 segmentos necessários e 64 varreduras, incluindo as que sucedem a primeira. O teto de varreduras é mais de seis vezes o de uma fotografia progressiva típica, com aproximadamente dez. Na medição, 64 varreduras foram aceitas em 259 ms e 304.064 KiB; 65 foram recusadas em 2 ms e 98.496 KiB. Os 2.646 passos da amostra do parecer foram recusados em 2 ms e 96.976 KiB. No limite de segmentos, 512 foram aceitos em 2 ms e 98.624 KiB; 513 foram recusados em 1 ms e 98.000 KiB. Segmentos descartados não consomem esse teto, permitindo fotografias com muitos metadados.

As combinações seguintes usam imagens sintéticas de três e quatro canais, com e sem orientação 6, em processos separados, um fio e cache desligado, no macOS arm64. Cada célula mostra o pico RSS em KiB; “R” indica recusa antes da decodificação. A entrada comum tem uma varredura com todos os canais; a separada tem uma por canal. Os números são observações, não garantia para todos os arquivos ou ambientes.

| Lado | Canais | Orientação | Comum | Separada |
|---:|---:|---:|---:|---:|
| 4.096 | 3 | sem | 205.328 | 305.456 |
| 4.096 | 3 | 6 | 250.480 | 284.496 |
| 4.096 | 4 | sem | 212.464 | 343.152 |
| 4.096 | 4 | 6 | 258.560 | 324.208 |
| 7.070 | 3 | sem | 227.600 | R 98.688 |
| 7.070 | 3 | 6 | 274.816 | R 97.456 |
| 7.070 | 4 | sem | 235.968 | R 98.480 |
| 7.070 | 4 | 6 | 280.736 | R 96.448 |

Nas amostras sintéticas do parecer, o JPEG de 64 × 64 com 2,45 milhões de APP1 vazios foi aceito em 38 ms, com 112.032 KiB de pico. A combinação grande com esses blocos foi recusada em 45 ms e 110.864 KiB; a combinação de 4.096 foi aceita em 635 ms e 336.384 KiB. As três amostras grandes com varreduras por canal foram recusadas com picos de 98.240, 98.496 e 98.336 KiB. Na rodada acima, o maior pico aceito foi 343.152 KiB (aproximadamente 351 MB). Em outra amostra aceita, o revisor mediu 382 MB, o maior pico observado no conjunto; uma repetição dessa amostra registrou 371.552 KiB (aproximadamente 380 MB). Ambos estão abaixo do alvo de 400 MB.
