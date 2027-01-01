import CryptoKit
import Foundation

/// Um aviso previsto, como a central de avisos o descreve. Quando tocar é decisão dela.
public struct AvisoPrevisto: Equatable, Sendable {
    public let id: String
    public let tipo: String
    public let item: String
    /// Nulo: o item saiu, ou o app não pode ler o módulo dele.
    public let titulo: String?
    public let devido: Date

    public init(id: String, tipo: String, item: String, titulo: String?, devido: Date) {
        (self.id, self.tipo, self.item, self.titulo, self.devido) = (id, tipo, item, titulo, devido)
    }
}

/// O que se pede ao sistema para uma hora.
public struct Alerta: Equatable, Sendable {
    public let identificador: String
    public let quando: Date
    public let texto: String
    public let tipo: String
    public let item: String
    public let conta: String

    public init(identificador: String, quando: Date, texto: String, tipo: String, item: String, conta: String) {
        (self.identificador, self.quando, self.texto) = (identificador, quando, texto)
        (self.tipo, self.item, self.conta) = (tipo, item, conta)
    }

    /// Muda com a hora ou o texto: é o que diz se o pedido guardado ainda serve.
    public var assinatura: String { "\(Int(quando.timeIntervalSince1970))|\(texto)" }
}

/// O que o sistema diz que está agendado.
public struct AlertaPendente: Equatable, Sendable {
    public let identificador: String
    public let assinatura: String
    public let item: String

    public init(identificador: String, assinatura: String, item: String) {
        (self.identificador, self.assinatura, self.item) = (identificador, assinatura, item)
    }
}

public enum PermissaoDeAlerta: String, Sendable {
    case indefinida, concedida, negada
}

/// A central de notificações do macOS. Teste nenhum chama a de verdade.
@MainActor
public protocol CentralDoMac: AnyObject {
    func permissao() async -> PermissaoDeAlerta
    func pedirPermissao() async -> Bool
    func pendentes() async -> [AlertaPendente]
    /// Com o mesmo identificador, substitui.
    func agendar(_ alerta: Alerta) async
    /// Sai o agendado e o que já tocou e está na Central de Notificações.
    func cancelar(_ identificadores: [String])
    /// Tudo deste app, sem esperar resposta: é o que a saída da conta faz primeiro.
    func cancelarTudo()
}

public enum Planejamento {
    /// Quantos pedidos pendentes o sistema guarda.
    public static let limite = 64
    public static let textoGenerico = "Você tem um aviso"
    /// Só estes podem mostrar o título. Dinheiro, e o que vier a existir, avisa sem dizer o quê.
    private static let comTitulo: Set<String> = ["tarefa", "evento"]

    /// Da conta só vai um resumo para o sistema.
    public static func marcaDaConta(_ titular: String) -> String {
        SHA256.hash(data: Data("alerta\u{0}\(titular)".utf8)).prefix(8)
            .map { String(format: "%02x", $0) }.joined()
    }

    /// Os mais próximos que ainda vão tocar, presos à conta.
    public static func alertas(
        de previstos: [AvisoPrevisto], conta titular: String, mostrarTitulo: Bool, agora: Date
    ) -> [Alerta] {
        let conta = marcaDaConta(titular)
        return previstos.filter { $0.devido > agora }
            .sorted { ($0.devido, $0.id) < ($1.devido, $1.id) }
            .prefix(limite)
            .map { aviso in
                let titulo = mostrarTitulo && comTitulo.contains(aviso.tipo) ? aviso.titulo : nil
                return Alerta(
                    identificador: "alerta.\(conta).\(aviso.id)", quando: aviso.devido,
                    texto: titulo ?? textoGenerico, tipo: aviso.tipo, item: aviso.item, conta: conta)
            }
    }

    /// Só o que mudou: o que falta ou está diferente é agendado; o que sobra é cancelado.
    public static func plano(
        desejados: [Alerta], pendentes: [AlertaPendente]
    ) -> (agendar: [Alerta], cancelar: [String]) {
        let guardados = Dictionary(pendentes.map { ($0.identificador, $0.assinatura) }) { primeiro, _ in primeiro }
        let querer = Set(desejados.map(\.identificador))
        return (
            desejados.filter { guardados[$0.identificador] != $0.assinatura },
            pendentes.map(\.identificador).filter { !querer.contains($0) })
    }
}
