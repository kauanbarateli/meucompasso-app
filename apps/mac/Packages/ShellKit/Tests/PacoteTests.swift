import Foundation
import ShellKit
import XCTest

final class PacoteTests: XCTestCase {
    private var raiz: URL!
    private var pacote: Pacote!

    override func setUpWithError() throws {
        let base = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        raiz = base.appendingPathComponent("pacote")
        try FileManager.default.createDirectory(
            at: raiz.appendingPathComponent("assets"), withIntermediateDirectories: true)
        for (nome, texto) in [
            ("index.html", "<!doctype html>"), ("assets/app-1.js", "1"), ("assets/app-1.css", "a{}"),
            ("assets/fonte.woff2", "f"), ("assets/foto.webp", "w"),
            ("assets/argon2.worker-1.js", "1"),
        ] {
            try Data(texto.utf8).write(to: raiz.appendingPathComponent(nome))
        }
        try Data("de fora".utf8).write(to: base.appendingPathComponent("segredo.txt"))
        try FileManager.default.createSymbolicLink(
            at: raiz.appendingPathComponent("assets/atalho.js"),
            withDestinationURL: base.appendingPathComponent("segredo.txt"))
        pacote = Pacote(raiz: raiz)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(at: raiz.deletingLastPathComponent())
    }

    private func pedir(_ texto: String) -> Recurso? { pacote.recurso(URL(string: texto)!) }

    func testServeOsArquivosComOTipoCerto() {
        XCTAssertEqual(pedir("pacote://app/")?.tipo, "text/html; charset=utf-8")
        XCTAssertEqual(pedir("pacote://app/index.html?fuso=x#y")?.tipo, "text/html; charset=utf-8")
        XCTAssertEqual(pedir("pacote://app/assets/app-1.js")?.tipo, "text/javascript; charset=utf-8")
        XCTAssertEqual(pedir("pacote://app/assets/app-1.css")?.tipo, "text/css; charset=utf-8")
        XCTAssertEqual(pedir("pacote://app/assets/fonte.woff2")?.tipo, "font/woff2")
        XCTAssertEqual(pedir("pacote://app/assets/app-1.js")?.dados, Data("1".utf8))
        XCTAssertEqual(pedir("pacote://app/assets/foto.webp")?.tipo, "image/webp")
    }

    /// Recarregar numa tela que não é a primeira pede o endereço dela, que não é arquivo.
    func testOEnderecoDeUmaTelaRecebeAPagina() {
        for url in ["pacote://app/tarefas", "pacote://app/ajustes", "pacote://app/primeiro-acesso"] {
            XCTAssertEqual(pedir(url)?.dados, Data("<!doctype html>".utf8), url)
        }
    }

    /// Endereço de `/api/` não é tela nem arquivo: quem responde é a rota local, ou ninguém.
    func testEnderecoDaApiNaoRecebeAPagina() {
        for caminho in ["api", "api/v1/capas/7", "api/v1/capas/0", "api/v1/consultas/tarefasDeHoje"] {
            XCTAssertNil(pedir("pacote://app/\(caminho)"), caminho)
        }
    }

    func testNaoSaiDaPastaDoPacote() {
        for url in [
            "pacote://app/../segredo.txt", "pacote://app/%2e%2e/segredo.txt",
            "pacote://app/assets/..%2f..%2fsegredo.txt", "pacote://app/assets/atalho.js",
            "pacote://app/assets", "pacote://app/nao-existe.js", "pacote://outro/index.html",
            "https://app/index.html",
        ] {
            XCTAssertNil(pedir(url), url)
        }
    }

    func testAPoliticaDeConteudoNaoDeixaAPaginaFalarComARede() {
        let politica = pedir("pacote://app/")?.cabecalhos["Content-Security-Policy"] ?? ""
        for trecho in [
            "default-src 'none'", "script-src 'self'", "style-src 'self'", "connect-src 'none'",
            "base-uri 'none'", "form-action 'none'",
        ] {
            XCTAssertTrue(politica.contains(trecho), trecho)
        }
        XCTAssertFalse(politica.contains("unsafe"))
        XCTAssertFalse(politica.contains("http"))
    }

    func testApenasOCofreESeuTrabalhadorRecebemPermissaoDeWebAssembly() {
        for url in ["pacote://app/cofre", "pacote://app/assets/argon2.worker-1.js"] {
            let politica = pedir(url)?.cabecalhos["Content-Security-Policy"] ?? ""
            XCTAssertTrue(politica.contains("'wasm-unsafe-eval'"))
            XCTAssertTrue(politica.contains("worker-src 'self'"))
            XCTAssertTrue(politica.contains("connect-src 'none'"))
        }
        for url in ["pacote://app/", "pacote://app/assets/app-1.js"] {
            let politica = pedir(url)?.cabecalhos["Content-Security-Policy"] ?? ""
            XCTAssertFalse(politica.contains("wasm"))
            XCTAssertFalse(politica.contains("worker-src"))
        }
    }
}
