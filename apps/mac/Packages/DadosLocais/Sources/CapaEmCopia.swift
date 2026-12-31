import Foundation
import ImageIO

/// Miniatura da conta: o banco cifra e autentica o registro com a chave e o titular da cópia.
public final class CapaEmCopia {
    public struct Registro: Codable, Sendable, Equatable {
        public let id: UUID
        public let versao: Int
        public let focoX: Int
        public let focoY: Int
        public let tipo: String
        public let miniatura: Data

        public init(id: UUID, versao: Int, focoX: Int, focoY: Int, tipo: String, miniatura: Data) {
            self.id = id
            self.versao = versao
            self.focoX = focoX
            self.focoY = focoY
            self.tipo = tipo
            self.miniatura = miniatura
        }

        fileprivate var valida: Bool {
            guard versao > 0, (0...10000).contains(focoX), (0...10000).contains(focoY),
                  !miniatura.isEmpty, miniatura.count <= 512_000 else { return false }
            guard let fonte = CGImageSourceCreateWithData(miniatura as CFData,
                [kCGImageSourceShouldCache: false] as CFDictionary),
                  let formato = CGImageSourceGetType(fonte) as String?,
                  (tipo == "image/jpeg" && formato == "public.jpeg") || (tipo == "image/png" && formato == "public.png"),
                  let propriedades = CGImageSourceCopyPropertiesAtIndex(fonte, 0, nil) as? [CFString: Any],
                  let largura = propriedades[kCGImagePropertyPixelWidth] as? Int,
                  let altura = propriedades[kCGImagePropertyPixelHeight] as? Int,
                  (1...2048).contains(largura), (1...2048).contains(altura),
                  CGImageSourceCreateImageAtIndex(fonte, 0, nil) != nil else { return false }
            return true
        }
    }

    public enum Falha: Error { case miniaturaInvalida }
    private static let chave = "conta.capa.painel"
    private let banco: BancoLocal

    public init(banco: BancoLocal) { self.banco = banco }

    public func guardar(_ registro: Registro) throws {
        guard registro.valida else { throw Falha.miniaturaInvalida }
        try banco.gravar(JSONEncoder().encode(registro), id: Self.chave)
    }

    public func ler() throws -> Registro? {
        guard let dados = try banco.procurar(id: Self.chave) else { return nil }
        let registro = try JSONDecoder().decode(Registro.self, from: dados)
        guard registro.valida else { throw Falha.miniaturaInvalida }
        return registro
    }

    /// Só uma leitura confirmada pelo serviço pode atualizar ou invalidar a miniatura.
    public func reconciliar(id: UUID?, versao: Int, focoX: Int, focoY: Int) throws {
        guard let anterior = try ler() else { return }
        guard id == anterior.id else { try apagar(); return }
        try guardar(Registro(id: anterior.id, versao: versao, focoX: focoX, focoY: focoY,
                             tipo: anterior.tipo, miniatura: anterior.miniatura))
    }

    public func apagar() throws { try banco.apagar(id: Self.chave) }
}
