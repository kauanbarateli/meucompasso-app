import Foundation

struct DestinoDoDrive: Sendable {
    enum Uso: Sendable {
        case ler
        case enviar(tamanho: Int)
    }

    enum Recusa: Error {
        case endereco
        case cabecalhos
    }

    private let esquema: String
    private let host: String
    private let porta: Int
    private let bucket: String

    /// A montagem fornece a origem e o bucket gravados no app.
    init?(origem: String, bucket: String) {
        guard let partes = Self.componentes(origem),
            Self.esquemaPermitido(partes),
            let esquema = partes.scheme, let host = partes.encodedHost,
            partes.percentEncodedPath.isEmpty || partes.percentEncodedPath == "/",
            partes.percentEncodedQuery == nil, Self.bucketValido(bucket)
        else { return nil }
        self.esquema = esquema
        self.host = host
        self.porta = Self.portaEfetiva(partes)
        self.bucket = bucket
    }

    func pedido(_ endereco: String, para uso: Uso, cabecalhos: [String: String]) throws -> URLRequest {
        guard let partes = Self.componentes(endereco), partes.scheme == esquema,
            partes.encodedHost == host, Self.portaEfetiva(partes) == porta,
            let consulta = partes.percentEncodedQuery, !consulta.isEmpty, let url = partes.url
        else { throw Recusa.endereco }
        let caminho = partes.percentEncodedPath.split(separator: "/", omittingEmptySubsequences: false)
        guard caminho.count == 3, caminho[0].isEmpty, caminho[1] == bucket,
            !caminho[2].isEmpty, caminho[2].utf8.allSatisfy(Self.byteDeChave)
        else { throw Recusa.endereco }

        var pedido = URLRequest(url: url)
        pedido.httpShouldHandleCookies = false
        switch uso {
        case .ler:
            guard cabecalhos.isEmpty else { throw Recusa.cabecalhos }
            pedido.httpMethod = "GET"
        case .enviar(let tamanho):
            let esperados = ["content-length": String(tamanho), "if-none-match": "*"]
            guard (1...50_000_000).contains(tamanho), cabecalhos.count == esperados.count,
                esperados.allSatisfy({ nome, valor in
                    cabecalhos.filter { $0.key.lowercased() == nome }.map(\.value) == [valor]
                })
            else { throw Recusa.cabecalhos }

            pedido.httpMethod = "PUT"
            pedido.setValue(String(tamanho), forHTTPHeaderField: "Content-Length")
            pedido.setValue("*", forHTTPHeaderField: "If-None-Match")
        }
        return pedido
    }

    private static func componentes(_ endereco: String) -> URLComponents? {
        guard let partes = URLComponents(string: endereco), let host = partes.encodedHost,
            !host.isEmpty, host.utf8.allSatisfy({ byteDeChave($0) || $0 == 46 }),
            partes.user == nil, partes.password == nil, partes.percentEncodedFragment == nil,
            partes.url?.absoluteString == endereco
        else { return nil }
        if let porta = partes.port, !(1...65535).contains(porta) { return nil }
        return partes
    }

    private static func portaEfetiva(_ partes: URLComponents) -> Int {
        partes.port ?? (partes.scheme == "https" ? 443 : 80)
    }

    private static func esquemaPermitido(_ partes: URLComponents) -> Bool {
        #if ENSAIO
            if partes.scheme == "http", partes.encodedHost == "127.0.0.1", partes.port != nil {
                return true
            }
        #endif
        return partes.scheme == "https"
    }

    private static func bucketValido(_ bucket: String) -> Bool {
        !bucket.isEmpty && bucket != "." && bucket != ".."
            && bucket.utf8.allSatisfy { byteDeChave($0) || $0 == 46 }
    }

    private static func byteDeChave(_ byte: UInt8) -> Bool {
        switch byte {
        case 48...57, 65...90, 97...122, 45, 95: true
        default: false
        }
    }
}
