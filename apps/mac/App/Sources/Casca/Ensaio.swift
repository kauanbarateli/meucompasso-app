#if ENSAIO
    import AppKit
    import OSLog
    import WebKit

    /// A janela do ensaio não toma o teclado de quem usa o Mac, e por isso o WebKit não desenharia o
    /// foco. Só no ensaio, ela se diz ativa: o que se vê é o que a pessoa vê com o app à frente.
    private final class JanelaComoAtiva: NSWindow {
        // O WebKit pergunta de um observador do laço principal, fora de qualquer tarefa, e a
        // conferência de ator em execução já derrubou o app ali. A resposta é fixa.
        nonisolated override var isKeyWindow: Bool { true }
        nonisolated override var isMainWindow: Bool { true }
    }

    /// Só existe na compilação de ensaio (`-DENSAIO`): um roteiro de fora conduz o app pela
    /// entrada e pela saída padrão, uma ordem em JSON por linha.
    @MainActor
    final class Ensaio {
        private var abertosFora: [String] = []
        private var morrer = false

        /// Entre receber a renovação e gravar: como o sistema encerrando o app naquele ponto.
        func antesDeGravar() {
            if morrer { kill(getpid(), SIGKILL) }
        }

        func anotar(_ url: URL) {
            abertosFora.append(url.absoluteString)
        }

        func comecar(casca: Casca, janela: NSWindow, pastaDeDados: URL) {
            let ordens = AsyncStream<String> { fila in
                Thread.detachNewThread {
                    while let linha = readLine() { fila.yield(linha) }
                    fila.finish()
                }
            }
            Task {
                responder(["pronto": true, "janela": janela.windowNumber])
                for await linha in ordens {
                    guard let ordem = try? JSONSerialization.jsonObject(with: Data(linha.utf8)) as? [String: String]
                    else { continue }
                    responder(await cumprir(ordem, casca: casca, janela: janela, pasta: pastaDeDados))
                }
                // Quem conduzia foi embora: o app não fica aberto sozinho.
                exit(0)
            }
        }

        private func cumprir(_ ordem: [String: String], casca: Casca, janela: NSWindow, pasta: URL) async
            -> [String: Any]
        {
            let marca = pasta.appendingPathComponent("marca-de-ensaio.txt")
            switch ordem["acao"] {
            case "estado":
                let menus = NSApp.mainMenu?.items.map { item in
                    [item.submenu?.title ?? ""] + (item.submenu?.items.map(\.title).filter { !$0.isEmpty } ?? [])
                }
                return [
                    "titulo": janela.title, "menus": menus ?? [], "url": casca.webView.url?.absoluteString ?? "",
                    "abertosFora": abertosFora, "visivel": janela.isVisible,
                    "sistema": ProcessInfo.processInfo.operatingSystemVersionString,
                    "pasta": pasta.path,
                ]
            case "js":
                do {
                    let valor = try await casca.webView.callAsyncJavaScript(
                        ordem["corpo"] ?? "", contentWorld: .page)
                    return ["valor": valor ?? NSNull()]
                } catch {
                    return ["erro": (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String ?? "falhou"]
                }
            case "menu":
                for item in (NSApp.mainMenu?.items ?? []).flatMap({ $0.submenu?.items ?? [] })
                where item.title == ordem["item"] {
                    if let acao = item.action {
                        // Encerrar espera a resposta num laço próprio. Chamado de dentro desta tarefa,
                        // ele prenderia a fila principal, e o ensaio pararia de atender.
                        if acao == #selector(NSApplication.terminate(_:)) {
                            NSApp.perform(acao, with: item, afterDelay: 0)
                            return ["feito": true]
                        }
                        return ["feito": NSApp.sendAction(acao, to: item.target, from: item)]
                    }
                }
                return ["feito": false]
            // O que há para voltar, e se o gesto de voltar existe.
            case "historico":
                let lista = casca.webView.backForwardList
                return [
                    "atras": lista.backList.count, "adiante": lista.forwardList.count,
                    "gesto": casca.webView.allowsBackForwardNavigationGestures,
                ]
            // O que o "Voltar" do menu de contexto faz.
            case "voltarDoContexto":
                return ["feito": casca.webView.goBack() != nil]
            // As teclas de voltar, entregues só à janela do ensaio: o teclado do Mac não é tocado.
            case "voltarDoTeclado":
                for (tecla, codigo) in [("[", UInt16(33)), (String(UnicodeScalar(NSLeftArrowFunctionKey)!), UInt16(123))] {
                    guard let evento = NSEvent.keyEvent(
                        with: .keyDown, location: .zero, modifierFlags: .command, timestamp: 0,
                        windowNumber: janela.windowNumber, context: nil, characters: tecla,
                        charactersIgnoringModifiers: tecla, isARepeat: false, keyCode: codigo)
                    else { return ["feito": false] }
                    if !janela.performKeyEquivalent(with: evento) { janela.sendEvent(evento) }
                }
                return ["feito": true]
            // Como quando a pessoa está no navegador: só o app do ensaio some e volta.
            case "segundoPlano":
                if ordem["valor"] == "sim" { NSApp.hide(nil) } else { NSApp.unhideWithoutActivation() }
                return ["feito": true]
            case "tema":
                // Só a janela do ensaio: o tema do Mac não muda.
                janela.appearance = NSAppearance(named: ordem["valor"] == "escuro" ? .darkAqua : .aqua)
                return ["feito": true]
            case "gravarMarca":
                do {
                    try Data((ordem["valor"] ?? "").utf8).write(to: marca)
                    return ["feito": true]
                } catch { return ["feito": false] }
            case "lerMarca":
                return ["valor": (try? String(contentsOf: marca, encoding: .utf8)) ?? NSNull()]
            // Onde um segredo poderia ter ficado: os arquivos do próprio app, que outro programa
            // não lê sem permissão, e o que este processo registrou.
            case "procurar":
                return Self.procurar((ordem["valor"] ?? "").split(separator: "\n").map(String.init))
            case "morrerAntesDeGravar":
                morrer = true
                return ["feito": true]
            case "tamanho":
                guard let largura = Double(ordem["largura"] ?? ""), let altura = Double(ordem["altura"] ?? "")
                else { return ["feito": false] }
                janela.setContentSize(NSSize(width: largura, height: altura))
                return ["feito": true]
            case "comoAtiva":
                // O WebKit observa a janela por KVO: trocada a classe com a página dentro, a
                // próxima troca de janela web lança exceção e o ator principal para de atender.
                let pagina = janela.contentView
                janela.contentView = NSView()
                object_setClass(janela, JanelaComoAtiva.self)
                janela.contentView = pagina
                janela.makeFirstResponder(casca.webView)
                NotificationCenter.default.post(name: NSWindow.didBecomeKeyNotification, object: janela)
                return ["feito": true]
            case "sair":
                exit(0)
            default:
                return ["erro": "ordem desconhecida"]
            }
        }

        /// Vários valores numa leitura só: os arquivos e o registro são grandes, e relê-los a cada
        /// segredo passava do prazo do caso.
        private static func procurar(_ valores: [String]) -> [String: Any] {
            let alvos = valores.map { Data($0.utf8) }
            let raiz = URL(fileURLWithPath: NSHomeDirectory())
            var (achados, lidos) = (valores.map { _ in [String]() }, 0)
            let arquivos = FileManager.default.enumerator(at: raiz, includingPropertiesForKeys: [.isRegularFileKey])
            while let arquivo = arquivos?.nextObject() as? URL {
                guard (try? arquivo.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true,
                    let dados = try? Data(contentsOf: arquivo)
                else { continue }
                lidos += 1
                for (i, alvo) in alvos.enumerated() where dados.range(of: alvo) != nil {
                    achados[i].append(arquivo.lastPathComponent)
                }
            }
            var mensagens: [String]?
            if let registro = try? OSLogStore(scope: .currentProcessIdentifier),
                let entradas = try? registro.getEntries(at: registro.position(timeIntervalSinceLatestBoot: 0))
            {
                mensagens = entradas.map(\.composedMessage)
            }
            var resposta: [String: Any] = [
                "lidos": lidos,
                "achados": valores.indices.map { i -> [String: Any] in
                    // Sem a leitura do registro não há contagem: faltar não é o mesmo que zero.
                    var achado: [String: Any] = ["arquivos": achados[i]]
                    if let mensagens { achado["registros"] = mensagens.filter { $0.contains(valores[i]) }.count }
                    return achado
                },
            ]
            if let mensagens { resposta["entradas"] = mensagens.count }
            return resposta
        }

        private func responder(_ corpo: [String: Any]) {
            guard let dados = try? JSONSerialization.data(withJSONObject: corpo) else { return }
            print("ensaio: \(String(decoding: dados, as: UTF8.self))")
            fflush(stdout)
        }
    }
#endif
