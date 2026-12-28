# 0042 · Vidro na barra do título do Mac

**Confirmado em 26/12/2026.** A barra do título usa `NSGlassEffectView` no macOS 26 ou posterior. A barra lateral e o conteúdo ficam sólidos. Os botões, o rótulo da janela e o comportamento de tela cheia continuam sendo do AppKit. Visualizar → Transparência da barra do título indica a escolha efetiva e explica quando o sistema impede o vidro. A preferência é do aparelho até o MC04-04. Reduzir transparência e Aumentar contraste impõem o fundo sólido sem reinício. O material é estático e Reduzir movimento também desativa as animações de abertura e fechamento configuráveis da janela.

A janela desativa a restauração de estado do macOS para evitar imagens do conteúdo em disco. O AppKit salva apenas o quadro pela preferência de tamanho e posição.

A lateral pertence à interface compartilhada do [ADR 0004](0004-web-mac.md) e é desenhada no `WKWebView`. Sua propriedade pública [`underPageBackgroundColor`](https://developer.apple.com/documentation/webkit/wkwebview/underpagebackgroundcolor) define a cor sob o conteúdo na rolagem. O app anterior escondia o fundo da página com KVC por uma chave privada. Mantemos a lateral sólida para preservar a navegação compartilhada com a web e usar apenas interfaces públicas. O material do título é do [AppKit](https://developer.apple.com/documentation/appkit/nsglasseffectview).

A partir do macOS 26, a Apple oferece [`webViewContentBackground(_:)`](https://developer.apple.com/documentation/swiftui/view/webviewcontentbackground%28_%3A%29), um modificador do `WebView` do SwiftUI. Uma migração futura teria de provar novamente o pacote local e sua política de conteúdo, a origem e os limites da ponte, a sessão e a substituição da página na troca de conta, as recusas de navegação e os links externos, e o roteiro de teclado, foco e contraste. Também teria de preservar o caminho sólido nos sistemas anteriores que o app ainda suporta.

## Contraprova com o fundo na mesma captura

No macOS 27.2.1, a captura isolada da janela deu 5,02:1 para os três fundos no tema Claro. Na contraprova, o [ScreenCaptureKit](https://developer.apple.com/documentation/screencapturekit/sccontentfilter/init%28display%3Aincluding%3A%29) compôs na mesma imagem apenas os números da janela do app e da janela de fundo, ambas do processo de ensaio. A borda exposta confirmou os RGB de cada fundo sem desvio. A amostra da barra, longe do título, variou até 84 níveis por canal no Claro e 28 no Grafite. A captura isolada não serve como prova da influência do fundo nesse macOS.

| Fundo da janela de ensaio | Barra no Claro (RGB) | Contraste no Claro | Barra no Grafite (RGB) | Contraste no Grafite |
|---|---|---:|---|---:|
| Branco | 244, 245, 245 | 6,79:1 | 47, 47, 49 | 5,18:1 |
| Preto | 160, 169, 169 | 4,72:1 | 23, 24, 25 | 6,07:1 |
| Colorido | 210, 200, 193 | 5,72:1 | 51, 35, 29 | 5,56:1 |

O medidor contrapõe os pixels do título aos mesmos pontos da captura com o título oculto e usa a luminância relativa em sRGB. Os seis cenários com vidro passaram de 4,5:1 na mesma execução, por isso a intensidade da tinta do material permanece como estava.
