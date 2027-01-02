import CryptoKit
import Foundation
import LocalAuthentication
import Security

// No pacote com assinatura local não há perfil para o Chaveiro de proteção de dados.
// O Chaveiro clássico do macOS é local. Nele só entra uma caixa autenticada para
// este serviço e conta. O material para reabri-la só funciona no mesmo Secure Enclave.
// TN3137 e “Storing CryptoKit Keys in the Keychain”, da Apple.
struct BoundClickUpKeys: ClickUpKeys {
    private let service: String
    private let binding: any DeviceBinding

    init(service: String, binding: any DeviceBinding = HardwareBinding()) {
        self.service = service
        self.binding = binding
    }

    // Ambos desligados para selecionar exclusivamente o Chaveiro local do macOS.
    func query(_ account: String) -> [CFString: Any] {
        [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: account,
         kSecUseDataProtectionKeychain: false, kSecAttrSynchronizable: false]
    }

    private enum Issue: Error { case unavailable }
    private struct Envelope: Codable {
        let device: Data
        let peer: Data
        let sealed: Data
    }

    private func derive(_ secret: SharedSecret, account: String) -> SymmetricKey {
        secret.hkdfDerivedSymmetricKey(using: SHA256.self, salt: Data(service.utf8),
                                      sharedInfo: Data(account.utf8), outputByteCount: 32)
    }

    func wrap(_ data: Data, for account: String) throws -> Data {
        let peer = P256.KeyAgreement.PrivateKey().publicKey
        let (device, secret) = try binding.agree(with: peer, restoring: nil)
        guard let sealed = try AES.GCM.seal(data, using: derive(secret, account: account)).combined
        else { throw Issue.unavailable }
        return try JSONEncoder().encode(Envelope(device: device, peer: peer.x963Representation, sealed: sealed))
    }

    func unwrap(_ data: Data, for account: String) throws -> Data {
        let box = try JSONDecoder().decode(Envelope.self, from: data)
        let peer = try P256.KeyAgreement.PublicKey(x963Representation: box.peer)
        let (_, secret) = try binding.agree(with: peer, restoring: box.device)
        return try AES.GCM.open(AES.GCM.SealedBox(combined: box.sealed), using: derive(secret, account: account))
    }

    private func stored(_ account: String) throws -> Data? {
        var fields = query(account)
        fields[kSecReturnData] = true
        fields[kSecMatchLimit] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(fields as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let bytes = result as? Data else { throw Issue.unavailable }
        return bytes
    }

    func read(_ account: String) throws -> Data? {
        try stored(account).map { try unwrap($0, for: account) }
    }

    func write(_ data: Data, for account: String) throws {
        let bytes = try wrap(data, for: account)
        guard try unwrap(bytes, for: account) == data else { throw Issue.unavailable }
        var fields = query(account)
        let values: [CFString: Any] = [kSecValueData: bytes]
        var status = SecItemUpdate(fields as CFDictionary, values as CFDictionary)
        if status == errSecItemNotFound {
            fields[kSecValueData] = bytes
            status = SecItemAdd(fields as CFDictionary, nil)
        }
        guard status == errSecSuccess, try stored(account) == bytes else { throw Issue.unavailable }
    }

    func remove(_ account: String) throws {
        let status = SecItemDelete(query(account) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound,
              try stored(account) == nil else { throw Issue.unavailable }
    }
}

protocol DeviceBinding: Sendable {
    func agree(with peer: P256.KeyAgreement.PublicKey, restoring: Data?) throws -> (Data, SharedSecret)
}

struct HardwareBinding: DeviceBinding {
    func agree(with peer: P256.KeyAgreement.PublicKey, restoring: Data?) throws -> (Data, SharedSecret) {
        let key: SecureEnclave.P256.KeyAgreement.PrivateKey
        if let restoring {
            let context = LAContext()
            context.interactionNotAllowed = true
            key = try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: restoring,
                                                                  authenticationContext: context)
        } else {
            key = try SecureEnclave.P256.KeyAgreement.PrivateKey()
        }
        return (key.dataRepresentation, try key.sharedSecretFromKeyAgreement(with: peer))
    }
}
