import CryptoKit
import Foundation

public enum FalhaDaAtualizacao: Error, Equatable {
    case semServidor
    case enderecoRecusado
    case listaIlegivel
    case assinaturaDaLista
    /// Uma lista mais velha que a última aceita: repetida por quem quer devolver uma versão retirada.
    case listaAntiga
    /// Tamanho, resumo ou assinatura do pacote não são os da lista.
    case pacoteDiferente
}

/// Três números e a compilação. Como texto, 0.10.0 viria antes de 0.9.0.
public struct Versao: Comparable, Sendable, Equatable {
    public let nome: String
    public let compilacao: Int
    private let partes: [Int]

    public init?(_ nome: String, compilacao: Int) {
        // O motor do sistema: o de `range(of:)` interrompe o processo no macOS 15 em alguns formatos.
        let formato = try? NSRegularExpression(pattern: #"\A\d{1,6}\.\d{1,6}\.\d{1,6}\z"#)
        guard formato?.firstMatch(in: nome, range: NSRange(location: 0, length: nome.utf16.count)) != nil,
            compilacao >= 0
        else { return nil }
        self.nome = nome
        self.compilacao = compilacao
        partes = nome.split(separator: ".").compactMap { Int($0) }
    }

    public var texto: String { "\(nome) (\(compilacao))" }

    public static func < (uma: Versao, outra: Versao) -> Bool {
        if uma.partes != outra.partes { return uma.partes.lexicographicallyPrecedes(outra.partes) }
        return uma.compilacao < outra.compilacao
    }
}

public struct PacoteDaVersao: Codable, Equatable, Sendable {
    public let versao: String
    public let compilacao: Int
    public let url: URL
    public let tamanho: Int
    /// Em hexadecimal.
    public let sha256: String
    /// Ed25519 sobre os bytes do pacote.
    public let assinatura: Data
    public let sistemaMinimo: String

    public init(
        versao: String, compilacao: Int, url: URL, tamanho: Int, sha256: String, assinatura: Data,
        sistemaMinimo: String
    ) {
        (self.versao, self.compilacao, self.url, self.tamanho) = (versao, compilacao, url, tamanho)
        (self.sha256, self.assinatura, self.sistemaMinimo) = (sha256, assinatura, sistemaMinimo)
    }

    public var numero: Versao? { Versao(versao, compilacao: compilacao) }

    func serveNo(_ sistema: OperatingSystemVersion) -> Bool {
        let partes = sistemaMinimo.split(separator: ".").map { Int($0) }
        guard let maior = partes.first ?? nil, !partes.contains(nil) else { return false }
        let menor = partes.count > 1 ? partes[1] ?? 0 : 0
        return (sistema.majorVersion, sistema.minorVersion) >= (maior, menor)
    }
}

/// A lista que o endereço da compilação devolve. Vem num envelope `{lista, assinatura}`: a
/// assinatura vale sobre os bytes de `lista`, e nada é lido antes de ela conferir.
public struct ListaDeVersoes: Codable, Equatable, Sendable {
    public static let formato = 1

    public let formato: Int
    /// Só cresce. Retirar uma versão é publicar outra lista, com série maior.
    public let serie: Int
    public let estavel: PacoteDaVersao
    public let teste: PacoteDaVersao?

    public init(serie: Int, estavel: PacoteDaVersao, teste: PacoteDaVersao? = nil) {
        (formato, self.serie, self.estavel, self.teste) = (Self.formato, serie, estavel, teste)
    }

    private struct Envelope: Codable {
        let lista: Data
        let assinatura: Data
    }

    public static func ler(_ dados: Data, chave: Curve25519.Signing.PublicKey) throws -> ListaDeVersoes {
        guard let envelope = try? JSONDecoder().decode(Envelope.self, from: dados) else {
            throw FalhaDaAtualizacao.listaIlegivel
        }
        guard chave.isValidSignature(envelope.assinatura, for: envelope.lista) else {
            throw FalhaDaAtualizacao.assinaturaDaLista
        }
        guard let lista = try? JSONDecoder().decode(ListaDeVersoes.self, from: envelope.lista),
            lista.formato == formato
        else { throw FalhaDaAtualizacao.listaIlegivel }
        return lista
    }

    /// Só versão maior que a instalada: o app não volta sozinho. O canal de teste só conta para
    /// quem o ligou.
    public func oferta(
        para atual: Versao, canalDeTeste: Bool, sistema: OperatingSystemVersion
    ) -> PacoteDaVersao? {
        [estavel, canalDeTeste ? teste : nil]
            .compactMap { $0 }
            .filter { $0.serveNo(sistema) && ($0.numero.map { $0 > atual } ?? false) }
            .max { ($0.numero ?? atual) < ($1.numero ?? atual) }
    }
}
