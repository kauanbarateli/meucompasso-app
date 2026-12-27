import CryptoKit
import Foundation

struct Vetores: Decodable {
    let cofres: [String: Cofre]
}

struct Cofre: Decodable {
    let account_id: String
    let vault_id: String
    let vault_key: String
    let key_proof: String
    let senha: Via
    let recuperacao: Via
}

struct Via: Decodable {
    let root: String?
    let secret: String?
    let envelope: String
    let verifier: String
}

func esperado(_ condicao: Bool, _ motivo: String) throws {
    if !condicao { throw NSError(domain: motivo, code: 1) }
}

func base64(_ escrito: String) throws -> Data {
    let valor = escrito.replacingOccurrences(of: "-", with: "+")
        .replacingOccurrences(of: "_", with: "/")
    let preenchido = valor + String(repeating: "=", count: (4 - valor.count % 4) % 4)
    guard let bytes = Data(base64Encoded: preenchido) else {
        throw NSError(domain: "base64 do vetor", code: 1)
    }
    return bytes
}

func tamanho(_ valor: Int) -> Data {
    withUnsafeBytes(of: UInt64(valor).littleEndian) { Data($0) }
}

func contexto(_ rotulo: String, _ cofre: Cofre) -> Data {
    let partes = [rotulo, cofre.account_id, cofre.vault_id].map { Data($0.utf8) }
    return partes.reduce(into: tamanho(partes.count)) { saida, parte in
        saida.append(tamanho(parte.count))
        saida.append(parte)
    }
}

func hkdf(_ chave: Data, _ rotulo: String, _ cofre: Cofre) -> SymmetricKey {
    HKDF<SHA256>.deriveKey(
        inputKeyMaterial: SymmetricKey(data: chave), salt: Data(),
        info: contexto(rotulo, cofre), outputByteCount: 32)
}

let vetor = try JSONDecoder().decode(
    Vetores.self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
try esperado(vetor.cofres.count == 2, "dois Cofres sintéticos")
for cofre in vetor.cofres.values {
    for (nome, via) in [("senha", cofre.senha), ("recuperacao", cofre.recuperacao)] {
        let raiz = try base64(via.root ?? via.secret ?? "")
        let verificador = hkdf(raiz, "cofre/1/\(nome)/verificador", cofre)
        let esperadoDaVia = try base64(via.verifier)
        try esperado(verificador.withUnsafeBytes { Data($0) } == esperadoDaVia, "verificador da via")
        let envelope = try base64(via.envelope)
        try esperado(envelope.count == 61 && envelope.first == 1, "formato do envelope")
        let caixa = try AES.GCM.SealedBox(combined: envelope.dropFirst())
        let claro = try AES.GCM.open(caixa, using: hkdf(raiz, "cofre/1/\(nome)/chave", cofre),
                                     authenticating: contexto("cofre/1/\(nome)/envelope", cofre))
        let chaveDoCofre = try base64(cofre.vault_key)
        try esperado(claro == chaveDoCofre, "chave do Cofre")
        let prova = hkdf(claro, "cofre/1/chave/prova", cofre)
        let provaEsperada = try base64(cofre.key_proof)
        try esperado(prova.withUnsafeBytes { Data($0) } == provaEsperada, "prova da chave")
    }
}
print("CryptoKit: verificador, envelope e prova de chave conferidos nas duas vias dos dois Cofres.")
