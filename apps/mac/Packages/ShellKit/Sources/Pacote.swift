import Foundation

public struct Recurso: Sendable {
    public let dados: Data
    public let tipo: String
    public let cabecalhos: [String: String]
}

/// Os arquivos da interface instalados com o app, servidos pelo esquema próprio.
public struct Pacote: Sendable {
    /// A página não fala com a rede: tudo passa pela ponte, e nada remoto é carregado.
    static let politicaDeConteudo = [
        "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'",
        "img-src 'self' data:", "connect-src 'none'", "frame-src 'none'", "object-src 'none'",
        "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
    ].joined(separator: "; ")

    private static let tipos = [
        "html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8",
        "css": "text/css; charset=utf-8", "json": "application/json; charset=utf-8",
        "woff2": "font/woff2", "png": "image/png", "svg": "image/svg+xml", "webp": "image/webp",
    ]

    private let raiz: URL

    public init(raiz: URL) {
        self.raiz = raiz.resolvingSymlinksInPath()
    }

    public func recurso(_ url: URL) -> Recurso? {
        guard url.scheme == Identidade.esquemaDoPacote, url.host == Identidade.hostDoPacote else {
            return nil
        }
        // O caminho já vem decodificado: `%2e%2e` e `%2f` aparecem aqui como `..` e `/`.
        let partes = url.path(percentEncoded: false).split(separator: "/").map(String.init)
        guard !partes.contains(".."), !partes.contains(".") else { return nil }
        var nome = partes.joined(separator: "/")
        // O endereço de uma tela, como `/tarefas`, não é arquivo: quem o entende é a página.
        let semArquivo = !FileManager.default.fileExists(atPath: raiz.appendingPathComponent(nome).path)
        if partes.isEmpty || ((nome as NSString).pathExtension.isEmpty && semArquivo) {
            nome = "index.html"
        }
        let arquivo = raiz.appendingPathComponent(nome).resolvingSymlinksInPath()
        guard arquivo.path.hasPrefix(raiz.path + "/"),
            let tipo = Self.tipos[arquivo.pathExtension.lowercased()],
            let dados = try? Data(contentsOf: arquivo)
        else { return nil }
        return Recurso(
            dados: dados, tipo: tipo,
            cabecalhos: [
                "Content-Type": tipo,
                "Content-Length": String(dados.count),
                "Content-Security-Policy": Self.politicaDeConteudo,
                "X-Content-Type-Options": "nosniff",
                "Access-Control-Allow-Origin": "\(Identidade.esquemaDoPacote)://\(Identidade.hostDoPacote)",
            ])
    }
}
