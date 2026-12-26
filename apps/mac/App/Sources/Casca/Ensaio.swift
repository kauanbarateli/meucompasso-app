#if ENSAIO
    import AppKit
    import WebKit

    /// Só existe na compilação de ensaio (`-DENSAIO`): um roteiro de fora conduz o app pela
    /// entrada e pela saída padrão, uma ordem em JSON por linha.
    @MainActor
    final class Ensaio {
        private var abertosFora: [String] = []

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
                        return ["feito": NSApp.sendAction(acao, to: item.target, from: item)]
                    }
                }
                return ["feito": false]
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
            case "sair":
                exit(0)
            default:
                return ["erro": "ordem desconhecida"]
            }
        }

        private func responder(_ corpo: [String: Any]) {
            guard let dados = try? JSONSerialization.data(withJSONObject: corpo) else { return }
            print("ensaio: \(String(decoding: dados, as: UTF8.self))")
            fflush(stdout)
        }
    }
#endif
