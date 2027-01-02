import Foundation

/// Um destino exclusivo no app sem conta. Nunca recebe o caminho nem os bytes da pessoa.
package enum PhotoSlot: Sendable, Equatable {
    case profile, panel, project(UUID), book(UUID)

    package var key: String {
        switch self {
        case .profile: "profile"
        case .panel: "panel"
        case .project(let id): "project." + id.uuidString.lowercased()
        case .book(let id): "book." + id.uuidString.lowercased()
        }
    }
}

package struct PhotoCrop: Sendable, Equatable {
    package let x, y, width, height: Double
}

package struct PhotoRequest: Sendable {
    package enum Action: Sendable, Equatable {
        case choose, read, discard(UUID), crop(UUID, PhotoCrop), apply(UUID, UUID, UUID?), remove(UUID)
    }

    package let slot: PhotoSlot
    package let action: Action

    package init(_ fields: [String: Any]) throws {
        let invalid = RecusaDaPonte.campoInvalido
        func exact(_ extras: String...) -> Bool {
            Set(fields.keys) == Set(["contract", "type", "action", "purpose", "owner_id"] + extras)
        }
        func id(_ name: String) throws -> UUID {
            guard let string = fields[name] as? String, let value = RotaDaCapa.photoID(string)
            else { throw invalid }
            return value
        }
        func fraction(_ name: String) throws -> Double {
            guard let n = fields[name] as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
                  (0...1).contains(n.doubleValue) else { throw invalid }
            return n.doubleValue
        }
        guard fields["contract"] as? String == Ponte.contrato, fields["type"] as? String == "fotos",
              fields.count <= 10,
              fields.values.allSatisfy({ ($0 as? String).map { $0.utf8.count <= 64 } ?? ($0 is NSNumber || $0 is NSNull) })
        else { throw invalid }
        switch fields["purpose"] as? String {
        case "foto_perfil" where fields["owner_id"] is NSNull: slot = .profile
        case "capa_painel" where fields["owner_id"] is NSNull: slot = .panel
        case "capa_projeto": slot = .project(try id("owner_id"))
        case "capa_livro": slot = .book(try id("owner_id"))
        default: throw invalid
        }
        switch fields["action"] as? String {
        case "escolher" where exact(): action = .choose
        case "ler" where exact(): action = .read
        case "descartar" where exact("selection_id"): action = .discard(try id("selection_id"))
        case "recortar" where exact("selection_id", "x", "y", "width", "height"):
            let box = try PhotoCrop(x: fraction("x"), y: fraction("y"),
                                    width: fraction("width"), height: fraction("height"))
            guard box.width > 0, box.height > 0, box.x + box.width <= 1, box.y + box.height <= 1
            else { throw invalid }
            action = .crop(try id("selection_id"), box)
        case "aplicar" where exact("selection_id", "photo_id", "previous_id"):
            let previous = fields["previous_id"] is NSNull ? nil : try id("previous_id")
            action = .apply(try id("selection_id"), try id("photo_id"), previous)
        case "remover" where exact("previous_id"): action = .remove(try id("previous_id"))
        default: throw invalid
        }
    }
}
