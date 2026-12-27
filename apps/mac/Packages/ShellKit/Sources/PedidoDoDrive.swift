import Foundation

/// O projeto que recebe a capa, como a tela o via: o app troca por comando, e conflito recusa.
public struct CapaDoProjeto: Sendable, Equatable {
    public let id: UUID
    public let versao: Int
    public let capa: UUID?
    public let pendente: UUID?

    public init(id: UUID, versao: Int, capa: UUID?, pendente: UUID?) {
        (self.id, self.versao, self.capa, self.pendente) = (id, versao, capa, pendente)
    }
}

public enum PedidoDoDrive: Sendable, Equatable {
    case escolher(varios: Bool)
    case escolherImagem
    case lerImagem(UUID)
    case descartarImagem(UUID)
    case recortarImagem(selecao: UUID, x: Double, y: Double, largura: Double, altura: Double, finalidade: String,
        projeto: CapaDoProjeto? = nil)
    case iniciar(selecao: UUID, pasta: UUID?, item: UUID?, nome: String?)
    case repetir(transferencia: UUID, nome: String?)
    case estado(UUID)
    case cancelar(UUID)
    case abrir(UUID)

    private static func capaDoProjeto(_ valor: Any?) -> CapaDoProjeto? {
        guard let campos = valor as? [String: Any], Set(campos.keys) == ["id", "version", "cover_id", "pending_cover_id"],
            let projeto = id(campos["id"]),
            let versao = campos["version"] as? NSNumber, CFGetTypeID(versao) != CFBooleanGetTypeID(),
            versao.doubleValue == Double(versao.intValue), versao.intValue >= 1,
            campos["cover_id"] is NSNull || id(campos["cover_id"]) != nil,
            campos["pending_cover_id"] is NSNull || id(campos["pending_cover_id"]) != nil
        else { return nil }
        return CapaDoProjeto(id: projeto, versao: versao.intValue, capa: id(campos["cover_id"]),
            pendente: id(campos["pending_cover_id"]))
    }

    static let tipos: Set<String> = [
        "escolherImagem", "lerImagem", "recortarImagem", "descartarImagem", "escolherArquivos", "iniciarEnvio", "estadoDaTransferencia", "cancelarTransferencia", "abrirArquivo",
    ]

    private static func id(_ valor: Any?) -> UUID? {
        guard let texto = valor as? String,
            texto.range(of: #"\A[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z"#,
                options: .regularExpression) != nil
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
            guard so("selection_id", "x", "y", "width", "height", "purpose", "project"),
                let selecao = id(corpo["selection_id"]),
                let x = numero("x"), let y = numero("y"), let largura = numero("width"),
                let altura = numero("height"), x >= 0, y >= 0, largura > 0, altura > 0,
                x + largura <= 1, y + altura <= 1,
                let finalidade = corpo["purpose"] as? String, ["foto_perfil", "capa_painel", "capa_projeto"].contains(finalidade),
                (finalidade == "capa_projeto") == (corpo["project"] != nil)
            else { throw recusa }
            var projeto: CapaDoProjeto?
            if finalidade == "capa_projeto" {
                projeto = capaDoProjeto(corpo["project"])
                guard projeto != nil else { throw recusa }
            }
            return .recortarImagem(selecao: selecao, x: x, y: y, largura: largura, altura: altura, finalidade: finalidade,
                projeto: projeto)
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
