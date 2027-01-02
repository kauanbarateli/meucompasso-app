import Foundation

/// O projeto ou o livro que recebe a capa, como a tela o via: o app troca pelo comando dele, e
/// conflito recusa.
public struct DonoDaCapa: Sendable, Equatable {
    public enum Tipo: Sendable, Equatable {
        case projeto, livro

        public var finalidade: String { self == .projeto ? "capa_projeto" : "capa_livro" }
        /// Onde o pedido da página leva o dono, e os nomes das duas colunas dele.
        var chave: String { self == .projeto ? "project" : "book" }
        public var campoDaCapa: String { self == .projeto ? "cover_id" : "photo_id" }
        public var campoDaPendencia: String { self == .projeto ? "pending_cover_id" : "pending_photo_id" }
    }

    public let tipo: Tipo
    public let id: UUID
    public let versao: Int
    public let capa: UUID?
    public let pendente: UUID?

    public init(tipo: Tipo, id: UUID, versao: Int, capa: UUID?, pendente: UUID?) {
        (self.tipo, self.id, self.versao, self.capa, self.pendente) = (tipo, id, versao, capa, pendente)
    }
}

public enum PedidoDoDrive: Sendable, Equatable {
    case escolher(varios: Bool)
    case escolherImagem
    case lerImagem(UUID)
    case descartarImagem(UUID)
    case recortarImagem(selecao: UUID, x: Double, y: Double, largura: Double, altura: Double, finalidade: String,
        dono: DonoDaCapa? = nil)
    case iniciar(selecao: UUID, pasta: UUID?, item: UUID?, nome: String?)
    case repetir(transferencia: UUID, nome: String?)
    case estado(UUID)
    case cancelar(UUID)
    case abrir(UUID)

    private static func donoDaCapa(_ valor: Any?, _ tipo: DonoDaCapa.Tipo) -> DonoDaCapa? {
        let (capa, pendencia) = (tipo.campoDaCapa, tipo.campoDaPendencia)
        guard let campos = valor as? [String: Any], Set(campos.keys) == ["id", "version", capa, pendencia],
            let dono = id(campos["id"]),
            let versao = campos["version"] as? NSNumber, CFGetTypeID(versao) != CFBooleanGetTypeID(),
            versao.doubleValue == Double(versao.intValue), versao.intValue >= 1,
            campos[capa] is NSNull || id(campos[capa]) != nil,
            campos[pendencia] is NSNull || id(campos[pendencia]) != nil
        else { return nil }
        return DonoDaCapa(tipo: tipo, id: dono, versao: versao.intValue, capa: id(campos[capa]),
            pendente: id(campos[pendencia]))
    }

    static let tipos: Set<String> = [
        "escolherImagem", "lerImagem", "recortarImagem", "descartarImagem", "escolherArquivos", "iniciarEnvio", "estadoDaTransferencia", "cancelarTransferencia", "abrirArquivo",
    ]

    private static func id(_ valor: Any?) -> UUID? {
        guard let texto = valor as? String,
            Expressao.casa(texto, #"\A[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z"#)
        else { return nil }
        return UUID(uuidString: texto)
    }

    static func ler(_ tipo: String, _ corpo: [String: Any]) throws -> PedidoDoDrive {
        func so(_ campos: String...) -> Bool {
            Set(corpo.keys).isSubset(of: Set(campos + ["contract", "type"]))
        }
        let recusa = RecusaDaPonte.campoInvalido
        switch tipo {
        case "escolherImagem":
            guard so() else { throw recusa }
            return .escolherImagem
        case "lerImagem":
            guard so("object_id"), let objeto = id(corpo["object_id"]) else { throw recusa }
            return .lerImagem(objeto)
        case "descartarImagem":
            guard so("selection_id"), let selecao = id(corpo["selection_id"]) else { throw recusa }
            return .descartarImagem(selecao)
        case "recortarImagem":
            func numero(_ nome: String) -> Double? {
                guard let n = corpo[nome] as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
                    n.doubleValue.isFinite else { return nil }
                return n.doubleValue
            }
            guard so("selection_id", "x", "y", "width", "height", "purpose", "project", "book"),
                let selecao = id(corpo["selection_id"]),
                let x = numero("x"), let y = numero("y"), let largura = numero("width"),
                let altura = numero("height"), x >= 0, y >= 0, largura > 0, altura > 0,
                x + largura <= 1, y + altura <= 1,
                let finalidade = corpo["purpose"] as? String,
                ["foto_perfil", "capa_painel", "capa_projeto", "capa_livro"].contains(finalidade),
                [DonoDaCapa.Tipo.projeto, .livro].allSatisfy({ (finalidade == $0.finalidade) == (corpo[$0.chave] != nil) })
            else { throw recusa }
            var dono: DonoDaCapa?
            if let tipo = [DonoDaCapa.Tipo.projeto, .livro].first(where: { $0.finalidade == finalidade }) {
                dono = donoDaCapa(corpo[tipo.chave], tipo)
                guard dono != nil else { throw recusa }
            }
            return .recortarImagem(selecao: selecao, x: x, y: y, largura: largura, altura: altura, finalidade: finalidade,
                dono: dono)
        case "escolherArquivos":
            guard so("multiple"), let varias = corpo["multiple"] as? NSNumber,
                CFGetTypeID(varias) == CFBooleanGetTypeID()
            else { throw recusa }
            return .escolher(varios: varias.boolValue)
        case "iniciarEnvio":
            let nome = corpo["name"] as? String
            if corpo["name"] != nil {
                guard let nome, (1...255).contains(nome.utf8.count),
                    nome.rangeOfCharacter(from: .controlCharacters.union(CharacterSet(charactersIn: "/\\:"))) == nil
                else { throw recusa }
            }
            if so("transfer_id", "name"), let transferencia = id(corpo["transfer_id"]) {
                return .repetir(transferencia: transferencia, nome: nome)
            }
            let pasta = id(corpo["parent_id"])
            let item = id(corpo["object_id"])
            guard so("selection_id", "parent_id", "object_id", "name"),
                let selecao = id(corpo["selection_id"]), pasta != nil || corpo["parent_id"] is NSNull,
                item != nil || corpo["object_id"] == nil
            else { throw recusa }
            return .iniciar(selecao: selecao, pasta: pasta, item: item, nome: nome)
        case "estadoDaTransferencia":
            guard so("transfer_id"), let transferencia = id(corpo["transfer_id"]) else { throw recusa }
            return .estado(transferencia)
        case "cancelarTransferencia":
            guard so("transfer_id"), let transferencia = id(corpo["transfer_id"]) else { throw recusa }
            return .cancelar(transferencia)
        case "abrirArquivo":
            guard so("object_id"), let item = id(corpo["object_id"]) else { throw recusa }
            return .abrir(item)
        default: throw RecusaDaPonte.tipoDesconhecido
        }
    }
}
