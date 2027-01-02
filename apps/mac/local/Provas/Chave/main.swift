import CryptoKit
import Foundation
import Security

// Somente o item descartável desta rodada, com o adaptador real e sem diálogo.
guard ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true",
      let service = Bundle.main.bundleIdentifier, service.hasPrefix("br.prova.chave."),
      CommandLine.arguments.count == 2 else { exit(64) }
let store = Chaveiro(servico: service)
var interactive = DarwinBoolean(true)
guard SecKeychainGetUserInteractionAllowed(&interactive) == errSecSuccess,
      !interactive.boolValue else { exit(65) }
#if FIRST
let version = 1
#else
let version = 2
#endif
do {
    if CommandLine.arguments[1] == "write" && version == 1 {
        let key = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
        try store.guardar(key, em: "teste")
        guard try store.ler("teste") == key else { exit(66) }
        print("v1 gravou e conferiu")
    } else {
        guard try store.ler("teste")?.count == 32 else { exit(67) }
        print("v\(version) leu sem interação")
    }
} catch let error as FalhaDoChaveiro {
    print("v\(version) OSStatus=\(error.status) interação necessária=\(error.status == errSecInteractionNotAllowed)")
} catch { exit(68) }
