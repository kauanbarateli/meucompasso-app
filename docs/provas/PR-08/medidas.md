# PR-08 · Medidas

Medido em 25/12/2026 em um Mac com **Apple M5**, 10 núcleos, 16 GB, macOS 27.2.1, com outros programas abertos. **Não é um M1.** Cada configuração rodou sozinha, pela fila de comandos pesados.

## Desbloqueio completo

Do início de um trabalhador novo até o fim: carregar o módulo e o WebAssembly, Argon2id, verificador, abrir o envelope, derivar a chave dos itens e decifrar **500 itens**. Sete repetições, em milissegundos.

| Motor | m=64 MiB, mediana (pior) | **m=128 MiB, mediana (pior)** | Itens e envelope, dentro do total |
|---|---|---|---|
| WKWebView do sistema, esquema próprio | não medido | **216 (222)** | 7 |
| WebKit 26.6 (Playwright) | 135 (149) | **242 (254)** | 8 a 10 |
| Chromium 153.0.8010.12 (Playwright, sem janela) | 106 (118) | **259 (299)** | 4 a 5 |

Não entram: rede, a conferência do verificador no servidor, nem desenhar a tela.

**Depois da mudança no formato**, a tabela acima **não foi refeita**. Ao desbloqueio foram somados um SHA-256 (o sal preso ao dono) e um HKDF (a prova da chave), e o Argon2id passou a receber um sal de 32 bytes. Não medi a duração de cada soma em separado. O total observado, em uma execução de conferência do medidor com sete repetições e a máquina ocupada por outros trabalhos, foi: WebKit 241 ms (pior 271) e WKWebView 241 ms (pior 244). Na tabela, antes da mudança: 242 (254) e 216 (222). Não separei as causas da diferença no WKWebView.

## Só o Argon2id, no Node 26.13.0

WebAssembly, t=3 salvo indicação. Primeira execução descartada, depois sete. Milissegundos.

| m | t | p | mínimo | mediana | máximo |
|---|---|---|---|---|---|
| 19 MiB | 2 | 1 | 27 | 28 | 30 |
| 64 MiB | 3 | 1 | 151 | 186 | 201 |
| 64 MiB | 3 | 4 | 163 | 193 | 210 |
| **128 MiB** | **3** | **1** | **287** | **389** | **516** |
| 256 MiB | 3 | 1 | 425 | 441 | 466 |

O Node foi mais lento que os navegadores nas mesmas configurações. Não investiguei o motivo. O produto não deriva no Node.

## O que isso diz sobre o M1

**O critério "até 1 segundo no M1" não está comprovado.** É só estimativa: os números públicos do Geekbench 6 em um núcleo são perto de 2.350 no [M1](https://everymac.com/mac-benchmarks/all-apple-silicon-macbook-air-benchmarks.html) e 4.250 no [M5](https://www.macrumors.com/2025/10/17/m5-chip-macbook-pro-geekbench-benchmark/), razão de cerca de 1,8. Aplicada ao pior caso nos navegadores (299 ms), dá perto de 540 ms. Aplicada ao pior do Node (516 ms), dá perto de 930 ms, quase sem folga. Largura de banda de memória pesa no Argon2 e o Geekbench não a representa bem.

**Como fechar:** em um Mac M1, rodar o comando de medida em [README.md](README.md). Se passar de 1 segundo, voltar para 64 MiB, o que exige trocar o custo nos dois conferidores e regerar os vetores.

## Não medido

M1. Firefox. Safari como aplicativo. Windows, Linux e aparelhos fracos. A versão mais antiga de macOS aceita. A taxa de um atacante com placa de vídeo. Uso de memória do processo durante a derivação. Implementação em Python (não é a do produto).
