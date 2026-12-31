/// A chave que a pessoa colou para conectar um serviço (ADR 0145). Só existe em memória, até o
/// pedido sair: não se escreve em lugar nenhum, nem quando alguém imprime o pedido.
public struct PedidoComChave: Sendable, Equatable, CustomStringConvertible,
    CustomDebugStringConvertible, CustomReflectable
{
    /// Só letras: entra no endereço do serviço.
    public let servico: String
    public let chave: String
    public let permissoes: [String]
    /// A conexão que recebe a chave nova.
    public let reconectar: String?
    /// O clique escolheu trazer as tarefas de tudo o que a chave alcança.
    public let trazer: Bool

    public init(
        servico: String, chave: String, permissoes: [String], reconectar: String? = nil,
        trazer: Bool = false
    ) {
        (self.servico, self.chave, self.permissoes) = (servico, chave, permissoes)
        (self.reconectar, self.trazer) = (reconectar, trazer)
    }

    public var description: String { "conexão por chave" }
    public var debugDescription: String { description }
    public var customMirror: Mirror { Mirror(self, children: [:]) }
}
