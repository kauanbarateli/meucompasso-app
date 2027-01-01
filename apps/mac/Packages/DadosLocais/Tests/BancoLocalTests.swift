import CryptoKit
import DadosLocais
import Foundation
import SQLite3
import XCTest

final class BancoLocalTests: XCTestCase {
    private let marca = Data("Título sintético que só pode estar em memória".utf8)

    func testReabreCopiaEProcuraTextoClaroNosArquivos() throws {
        let pasta = try pastaTemporaria()
        defer { try? FileManager.default.removeItem(at: pasta) }
        let chave = SymmetricKey(size: .bits256)
        let arquivo = pasta.appendingPathComponent("copia.sqlite")
        do {
            let banco = try BancoLocal(arquivo: arquivo, titular: "conta-a", chave: chave, tabela: .copia)
            try banco.gravar(marca, id: "registro-a")
            XCTAssertEqual(try banco.ler().registros.map(\.dados), [marca])
            try banco.transacao {
                try banco.gravar(marca, id: "registro-a")
                let arquivos = try FileManager.default.contentsOfDirectory(atPath: pasta.path)
                XCTAssertTrue(arquivos.contains("copia.sqlite-journal"))
                try conferirBytes(em: pasta)
            }
            try conferirBytes(em: pasta)
        }
        let reaberto = try BancoLocal(arquivo: arquivo, titular: "conta-a", chave: chave, tabela: .copia)
        XCTAssertEqual(try reaberto.ler().registros.map(\.dados), [marca])
        try conferirBytes(em: pasta)
    }

    func testUmaLinhaTrocadaDeIdentificadorOuDeTabelaNaoDerrubaAsOutras() throws {
        let pasta = try pastaTemporaria()
        defer { try? FileManager.default.removeItem(at: pasta) }
        let chave = SymmetricKey(size: .bits256)
        let arquivo = pasta.appendingPathComponent("copia.sqlite")
        do {
            let copia = try BancoLocal(arquivo: arquivo, titular: "conta-a", chave: chave, tabela: .copia)
            try copia.gravar(marca, id: "original")
            try copia.gravar(Data("Outra linha intacta".utf8), id: "intacta")
        }

        var conexao: OpaquePointer?
        XCTAssertEqual(sqlite3_open(arquivo.path, &conexao), SQLITE_OK)
        XCTAssertEqual(sqlite3_exec(conexao, "UPDATE records SET id = 'trocada' WHERE id = 'original'",
                                    nil, nil, nil), SQLITE_OK)
        sqlite3_close(conexao)

        let copia = try BancoLocal(arquivo: arquivo, titular: "conta-a", chave: chave, tabela: .copia)
        let leitura = try copia.ler()
        XCTAssertEqual(leitura.registros.map(\.id), ["intacta"])
        XCTAssertEqual(leitura.ilegiveis, 1)

        let outraConta = try BancoLocal(arquivo: arquivo, titular: "conta-b", chave: chave, tabela: .copia)
        XCTAssertEqual(try outraConta.ler().registros.count, 0)
        XCTAssertEqual(try outraConta.ler().ilegiveis, 2)

        let pendencias = try BancoLocal(arquivo: arquivo, titular: "conta-a", chave: chave, tabela: .pendencias)
        XCTAssertEqual(try pendencias.ler().registros.count, 0)
        XCTAssertEqual(try pendencias.ler().ilegiveis, 2)
    }

    func testLeituraCifradaDeDezMilTarefas() throws {
        let pasta = try pastaTemporaria()
        defer { try? FileManager.default.removeItem(at: pasta) }
        let chave = SymmetricKey(size: .bits256)
        let arquivo = pasta.appendingPathComponent("copia.sqlite")
        do {
            let banco = try BancoLocal(arquivo: arquivo, titular: "conta-a", chave: chave, tabela: .copia)
            try banco.transacao {
                for indice in 0..<10_000 {
                    let linha = TarefaDeEnsaio(
                        id: String(format: "%05d", indice),
                        title: "Tarefa sintética \(indice)",
                        due_on: String(format: "2026-12-%02d", 1 + indice % 26))
                    try banco.gravar(JSONEncoder().encode(linha), id: linha.id)
                }
            }
        }
        let inicio = ContinuousClock.now
        let banco = try BancoLocal(arquivo: arquivo, titular: "conta-a", chave: chave, tabela: .copia)
        let leitura = try banco.ler()
        let decodificador = JSONDecoder()
        let tarefas = try leitura.registros.map { try decodificador.decode(TarefaDeEnsaio.self, from: $0.dados) }
        let ordenadas = tarefas.sorted { ($0.due_on, $0.id) < ($1.due_on, $1.id) }
        print("SQLite: abre, decifra, decodifica e ordena dez mil tarefas em \(ContinuousClock.now - inicio)")
        XCTAssertEqual(leitura.ilegiveis, 0)
        XCTAssertEqual(ordenadas.count, 10_000)
        XCTAssertEqual(ordenadas.first?.id, "00000")
    }

    private struct TarefaDeEnsaio: Codable {
        let id: String
        let title: String
        let due_on: String
    }

    private func pastaTemporaria() throws -> URL {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: pasta, withIntermediateDirectories: false)
        return pasta
    }

    private func conferirBytes(em pasta: URL) throws {
        let lista = try FileManager.default.contentsOfDirectory(at: pasta, includingPropertiesForKeys: nil)
        XCTAssertFalse(lista.isEmpty)
        for url in lista {
            XCTAssertNil(try Data(contentsOf: url).range(of: marca))
        }
    }
}
