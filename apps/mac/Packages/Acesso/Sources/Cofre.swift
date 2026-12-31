import Foundation
import Security

/// Onde os segredos do app ficam. No app é o Chaveiro do macOS; nos testes, a memória.
public protocol Cofre: Sendable {
    /// Nunca faz o sistema perguntar nada: o que pediria senha falha.
    func ler(_ nome: String) throws -> Data?
    /// A única leitura que pode abrir um diálogo. Só depois de a pessoa agir.
    func lerPerguntando(_ nome: String) throws -> Data?
    func guardar(_ dados: Data, em nome: String) throws
    func apagar(_ nome: String) throws
}

public struct FalhaDoChaveiro: Error, Equatable {
    public let status: OSStatus

    public init(status: OSStatus) {
        self.status = status
    }
}

/// Itens genéricos do Chaveiro da pessoa, separados pelo serviço: cada identificador de app tem
/// o seu, e o app de teste nunca lê o do app de verdade. O Chaveiro que só sai deste aparelho
/// pede uma assinatura com conta da Apple, que o projeto ainda não tem.
public struct Chaveiro: Cofre {
    /// Uma operação por vez: poder perguntar vale para o processo inteiro.
    private static let vez = NSLock()
    private let servico: String

    /// Desde que existe, nada do app faz o macOS pedir senha: o que não abre calado falha. A
    /// chave é antiga e marcada como obsoleta, mas é a que vale para o Chaveiro que o app usa
    /// sem assinatura com conta da Apple.
    public init(servico: String) {
        self.servico = servico
        SecKeychainSetUserInteractionAllowed(false)
    }

    private func item(_ nome: String) -> [CFString: Any] {
        [kSecClass: kSecClassGenericPassword, kSecAttrService: servico, kSecAttrAccount: nome]
    }

    public func ler(_ nome: String) throws -> Data? {
        try Self.vez.withLock { try copiar(nome) }
    }

    public func lerPerguntando(_ nome: String) throws -> Data? {
        try Self.vez.withLock {
            SecKeychainSetUserInteractionAllowed(true)
            defer { SecKeychainSetUserInteractionAllowed(false) }
            return try copiar(nome)
        }
    }

    private func copiar(_ nome: String) throws -> Data? {
        var pedido = item(nome)
        pedido[kSecReturnData] = true
        pedido[kSecMatchLimit] = kSecMatchLimitOne
        var achado: CFTypeRef?
        let status = SecItemCopyMatching(pedido as CFDictionary, &achado)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw FalhaDoChaveiro(status: status) }
        return achado as? Data
    }

    public func guardar(_ dados: Data, em nome: String) throws {
        Self.vez.lock()
        defer { Self.vez.unlock() }
        var status = SecItemUpdate(item(nome) as CFDictionary, [kSecValueData: dados] as CFDictionary)
        if status == errSecItemNotFound {
            var novo = item(nome)
            novo[kSecValueData] = dados
            status = SecItemAdd(novo as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw FalhaDoChaveiro(status: status) }
    }

    /// Só nomes deste serviço, sem ler os valores nem abrir diálogo.
    public func nomes() throws -> [String] {
        try Self.vez.withLock {
            let pedido: [CFString: Any] = [
                kSecClass: kSecClassGenericPassword, kSecAttrService: servico,
                kSecReturnAttributes: true, kSecMatchLimit: kSecMatchLimitAll,
            ]
            var achado: CFTypeRef?
            let status = SecItemCopyMatching(pedido as CFDictionary, &achado)
            if status == errSecItemNotFound { return [] }
            guard status == errSecSuccess else { throw FalhaDoChaveiro(status: status) }
            guard let itens = achado as? [[String: Any]] else {
                throw FalhaDoChaveiro(status: errSecDecode)
            }
            return try itens.map { item in
                guard let nome = item[kSecAttrAccount as String] as? String else {
                    throw FalhaDoChaveiro(status: errSecDecode)
                }
                return nome
            }
        }
    }

    public func apagar(_ nome: String) throws {
        Self.vez.lock()
        defer { Self.vez.unlock() }
        let status = SecItemDelete(item(nome) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw FalhaDoChaveiro(status: status)
        }
    }
}
