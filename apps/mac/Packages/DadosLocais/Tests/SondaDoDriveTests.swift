// Origem: sondas da revisão REV-DRIVE-MAC, adaptadas como regressões deste ticket.
import CryptoKit
import CoreGraphics
import ImageIO
import Foundation
import XCTest

@testable import DadosLocais
import ShellKit

@MainActor
final class SondaDoDriveTests: XCTestCase {
    private let n1 = "11111111-1111-4111-8111-111111111111"
    private let n2 = "22222222-2222-4222-8222-222222222222"
    private let v = "33333333-3333-4333-8333-333333333333"
    private var pasta: URL!
    private var raiz: URL { pasta.appendingPathComponent("transferencias") }

    override func setUp() async throws {
        Roteiro.zerar()
        pasta = FileManager.default.temporaryDirectory.appendingPathComponent("sonda-" + UUID().uuidString)
        try FileManager.default.createDirectory(at: pasta, withIntermediateDirectories: false)
    }
    override func tearDown() async throws { try? FileManager.default.removeItem(at: pasta) }

    private func drive() async throws -> DriveNoMac {
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [Roteiro.self]
        let cliente = try XCTUnwrap(ClienteDaAPI(
            configuracao: ConfiguracaoDoServico(endereco: URL(string: "http://127.0.0.1:3201")!,
                email: "ensaio@exemplo.invalid", senha: "sintetica"),
            versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))
        guard case .conta = await cliente.conta(tela: 1).resultado else {
            XCTFail("a conta sintética precisa entrar antes da sonda")
            throw CancellationError()
        }
        return try XCTUnwrap(DriveNoMac(cliente: cliente, origem: "https://objetos.exemplo.invalid",
            bucket: "privado", raiz: raiz))
    }

    private func escolher(_ drive: DriveNoMac, _ nome: String, bytes: Int) throws -> UUID {
        let url = pasta.appendingPathComponent(nome)
        try Data("%PDF-1.7\n".utf8).write(to: url)
        XCTAssertEqual(truncate(url.path, off_t(bytes)), 0)
        let id = UUID()
        drive.escolhas[id] = .init(url: url, nome: nome, tipo: .pdf, tamanho: bytes,
            identidade: try CopiaDoDrive.identificar(url), vence: ContinuousClock().now + .seconds(600))
        return id
    }
    private func iniciar(_ drive: DriveNoMac, _ escolha: UUID) async throws -> UUID {
        let r = await drive.responder(.iniciar(selecao: escolha, pasta: nil, item: nil, nome: nil), tela: 1, janela: nil)
        guard case .dados(let d) = r.resultado,
            let texto = try JSONSerialization.jsonObject(with: d, options: .fragmentsAllowed) as? String
        else { XCTFail("\(r.resultado)"); throw CancellationError() }
        return try XCTUnwrap(UUID(uuidString: texto))
    }
    private func esperar(_ segundos: Double, _ condicao: () -> Bool) async -> Bool {
        let fim = ContinuousClock().now + .seconds(segundos)
        while ContinuousClock().now < fim {
            if condicao() { return true }
            try? await Task.sleep(for: .milliseconds(20))
        }
        return condicao()
    }
    private func noDisco() -> (arquivos: Int, bytes: Int) {
        let todos = FileManager.default.enumerator(at: raiz, includingPropertiesForKeys: [.fileSizeKey])?
            .compactMap { $0 as? URL }.filter { $0.pathExtension == "dados" } ?? []
        return (todos.count, todos.reduce(0) { $0 + ((try? $1.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0) })
    }

    /// Quatro envios de 50 MB falham por falta de rede. A página recarrega ou a conta troca.
    func testTrocaDeContaComEnviosQueFalharam() async throws {
        let drive = try await drive()
        Roteiro.padrao = { _ in .semRede }
        var ids: [UUID] = []
        for i in 0..<4 { ids.append(try await iniciar(drive, escolher(drive, "a\(i).pdf", bytes: 50_000_000))) }
        let falharam = await esperar(20) { ids.allSatisfy { drive.transferencias[$0]?.etapa == .falhou } }
        XCTAssertTrue(falharam)
        print("SONDA antes da troca:", noDisco(), ids.map { drive.transferencias[$0]?.falha?.codigo ?? "-" })
        drive.invalidar()
        _ = await esperar(3) { noDisco().arquivos == 0 }
        print("SONDA 3 s depois de invalidar(): arquivos da conta anterior no disco =", noDisco())
        let novo = try await iniciar(drive, escolher(drive, "b.pdf", bytes: 1_000_000))
        let saiu = await esperar(6) { drive.transferencias[novo]?.etapa != .aguardando }
        print("SONDA envio da conta seguinte, 6 s depois:", drive.transferencias[novo]?.etapa.rawValue ?? "-")
        XCTAssertEqual(noDisco().arquivos == 0 || saiu, true, "a vaga da conta anterior não voltou")
        XCTAssertTrue(saiu, "o envio novo não sai de aguardando")
        drive.encerrar()
    }

    /// Contraprova: cancelar um a um devolve as vagas.
    func testCancelarUmAUmDevolve() async throws {
        let drive = try await drive()
        Roteiro.padrao = { _ in .semRede }
        var ids: [UUID] = []
        for i in 0..<4 { ids.append(try await iniciar(drive, escolher(drive, "a\(i).pdf", bytes: 50_000_000))) }
        _ = await esperar(20) { ids.allSatisfy { drive.transferencias[$0]?.etapa == .falhou } }
        for id in ids { _ = await drive.responder(.cancelar(id), tela: 1, janela: nil) }
        let limpou = await esperar(3) { noDisco().arquivos == 0 }
        XCTAssertTrue(limpou)
        drive.encerrar()
    }

    /// O registro ficou sem resposta e, na volta, a reserva já tinha vencido.
    func testReservaVencidaDepoisDeRegistroSemResposta() async throws {
        let drive = try await drive()
        var pedidos = 0
        Roteiro.padrao = { p in
            if p.caminho.hasSuffix("/pedir") {
                pedidos += 1
                if pedidos == 2 { return .json(409, #"{"error":{"code":"envio_vencido","message":"x"}}"#) }
                let solicitado = p.campo("object_id")
                let id = solicitado.isEmpty ? (pedidos == 1 ? self.n1 : self.n2) : solicitado
                return .json(200, #"{"data":{"id":"\#(id)","version_id":"\#(self.v)"}}"#)
            }
            if p.caminho.hasSuffix("/comandos") {
                if pedidos == 1 { return .semRede }
                return .json(200, Roteiro.recibo(p.campo("entity_id")))
            }
            if p.caminho.hasSuffix("/finalizar") { return .json(404, #"{"error":{"code":"nao_encontrado","message":"x"}}"#) }
            return .semRede
        }
        let id = try await iniciar(drive, escolher(drive, "a.pdf", bytes: 1000))
        for volta in 1...3 {
            _ = await esperar(10) { drive.transferencias[id]?.etapa == .falhou && drive.transferencias[id]?.tarefa == nil }
            print("SONDA volta \(volta):", drive.transferencias[id]?.falha?.codigo ?? "-")
            if volta < 3 { _ = await drive.responder(.repetir(transferencia: id, nome: nil), tela: 1, janela: nil) }
        }
        let registrado = Roteiro.vistos.last { $0.caminho.hasSuffix("/comandos") }?.campo("entity_id")
        let finalizado = Roteiro.vistos.last { $0.caminho.hasSuffix("/finalizar") }?.campo("id")
        print("SONDA item registrado:", registrado ?? "-", "item finalizado:", finalizado ?? "-")
        XCTAssertEqual(registrado, finalizado, "o app registrou um item e enviou o conteúdo de outro")
        drive.encerrar()
    }

    /// O primeiro cancelamento cai sem rede; o item muda de versão (renomeado); cancela de novo.
    func testCancelarDeNovoDepoisDeOItemMudar() async throws {
        let drive = try await drive()
        var versao = 1
        var rede = false
        Roteiro.padrao = { p in
            if p.caminho.hasSuffix("/pedir") { return .json(200, #"{"data":{"id":"\#(self.n1)","version_id":"\#(self.v)"}}"#) }
            if p.caminho.hasSuffix("/finalizar") { return .semRede }
            if p.caminho.hasSuffix("/consultas/drive") {
                return .json(200, #"{"data":{"items":[{"id":"\#(self.n1)","parent_id":null,"name":"a.pdf","kind":"file","version":\#(versao),"origin":"upload","media_type":null,"status":"pending","modified_at":"2026-12-26T10:00:00.000Z","trash_id":null,"deleted_at":null,"expires_at":null}],"total_bytes":0,"trash_bytes":0}}"#)
            }
            if p.campo("command") == "excluirItemDoDrive" {
                guard rede else { return .semRede }
                let vista = (p.objeto["observed_version"] as? Int) ?? 0
                return .json(200, vista == versao ? Roteiro.recibo(self.n1) : Roteiro.recusado("versao_antiga", self.n1))
            }
            return .json(200, Roteiro.recibo(p.campo("entity_id")))
        }
        let id = try await iniciar(drive, escolher(drive, "a.pdf", bytes: 1000))
        _ = await esperar(10) { drive.transferencias[id]?.etapa == .falhou }
        let um = await drive.responder(.cancelar(id), tela: 1, janela: nil)
        print("SONDA cancelar sem rede:", um.resultado)
        let limpou = await esperar(3) { noDisco().arquivos == 0 }
        XCTAssertTrue(limpou, "a cópia ficou no disco com o serviço sem responder")
        XCTAssertEqual(drive.transferencias[id]?.etapa, .cancelada)
        (versao, rede) = (2, true)
        let conflito = await drive.responder(.cancelar(id), tela: 1, janela: nil)
        guard case .falha(let codigo, _) = conflito.resultado else {
            XCTFail("O cancelamento com a versão antiga precisa receber uma recusa definitiva.")
            return
        }
        XCTAssertEqual(codigo, "versao_antiga")
        let retomado = await drive.responder(.cancelar(id), tela: 1, janela: nil)
        guard case .dados = retomado.resultado else {
            XCTFail("A nova tentativa deveria consultar a versão atual e cancelar.")
            return
        }
        XCTAssertNil(drive.transferencias[id], "o envio não pode mais ser cancelado")
        drive.encerrar()
    }

    func testRecortesDasDuasFinalidadesUsamTransporteNativoSemRegistrarItemDoDrive() async throws {
        let drive = try await drive()
        defer { drive.encerrar() }
        Roteiro.padrao = { p in
            if p.caminho.hasSuffix("/pedir") {
                return .json(200, #"{"data":{"id":"\#(self.n1)","version_id":"\#(self.v)"}}"#)
            }
            if p.caminho.hasSuffix("/finalizar") { return .json(200, #"{"data":{}}"#) }
            return .semRede
        }
        let contexto = try XCTUnwrap(CGContext(data: nil, width: 1600, height: 800,
            bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        let pixels = try XCTUnwrap(contexto.makeImage())
        let dados = NSMutableData()
        let destino = try XCTUnwrap(CGImageDestinationCreateWithData(dados as CFMutableData, "public.png" as CFString, 1, nil))
        CGImageDestinationAddImage(destino, pixels, nil)
        XCTAssertTrue(CGImageDestinationFinalize(destino))
        let imagem = try ImagemParaRecorte(dados: dados as Data)
        for (finalidade, largura) in [("foto_perfil", 0.5), ("capa_painel", 1.0)] {
            let selecao = UUID()
            drive.imagemEscolhida = (selecao, imagem)
            let resposta = await drive.responder(.recortarImagem(selecao: selecao, x: 0, y: 0,
                largura: largura, altura: 1, finalidade: finalidade), tela: 1, janela: nil)
            guard case .dados(let dados) = resposta.resultado,
                let id = try JSONSerialization.jsonObject(with: dados, options: .fragmentsAllowed) as? String,
                let transferencia = UUID(uuidString: id) else { return XCTFail("recorte não iniciou") }
            let terminou = await esperar(10) { drive.transferencias[transferencia]?.etapa == .concluida }
            XCTAssertTrue(terminou, drive.transferencias[transferencia]?.falha?.codigo ?? "sem conclusão")
            XCTAssertEqual(Roteiro.vistos.last { $0.caminho.hasSuffix("/pedir") }?.campo("purpose"), finalidade)
            XCTAssertNil(drive.imagemEscolhida)
        }
        XCTAssertFalse(Roteiro.vistos.contains { $0.caminho.hasSuffix("/comandos") })
    }

    /// Sem pintar, a imagem é toda transparente.
    private func imagemSintetica(opaca: Bool = false) throws -> ImagemParaRecorte {
        let contexto = try XCTUnwrap(CGContext(data: nil, width: 1600, height: 800,
            bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        if opaca {
            contexto.setFillColor(CGColor(red: 0.2, green: 0.4, blue: 0.6, alpha: 1))
            contexto.fill(CGRect(x: 0, y: 0, width: 1600, height: 800))
        }
        let pixels = try XCTUnwrap(contexto.makeImage())
        let dados = NSMutableData()
        let destino = try XCTUnwrap(CGImageDestinationCreateWithData(dados as CFMutableData, "public.png" as CFString, 1, nil))
        CGImageDestinationAddImage(destino, pixels, nil)
        XCTAssertTrue(CGImageDestinationFinalize(destino))
        return try ImagemParaRecorte(dados: dados as Data)
    }

    func testAsTresFinalidadesEnviamPNGComTransparenciaEJPEGSemEla() async throws {
        let drive = try await drive()
        defer { drive.encerrar() }
        Roteiro.padrao = { p in
            if p.caminho.hasSuffix("/pedir") { return .json(200, #"{"data":{"id":"\#(self.n1)","version_id":"\#(self.v)"}}"#) }
            if p.caminho.hasSuffix("/finalizar") { return .json(200, #"{"data":{}}"#) }
            if p.campo("command") == "alterarCapaDoProjeto" {
                return .json(200, Roteiro.recibo(p.campo("entity_id"), versao: 4, tipo: "projeto"))
            }
            if p.campo("command") == "alterarCapaDoLivro" {
                return .json(200, Roteiro.recibo(p.campo("entity_id"), versao: 4, tipo: "obra"))
            }
            return .semRede
        }
        let item = try XCTUnwrap(UUID(uuidString: v))
        let donos: [String: DonoDaCapa] = [
            "capa_projeto": DonoDaCapa(tipo: .projeto, id: item, versao: 3, capa: nil, pendente: nil),
            "capa_livro": DonoDaCapa(tipo: .livro, id: item, versao: 3, capa: nil, pendente: nil),
        ]
        for (opaca, nome) in [(false, "imagem.png"), (true, "imagem.jpg")] {
            for (finalidade, largura) in [("foto_perfil", 0.5), ("capa_painel", 1.0), ("capa_projeto", 0.625),
                ("capa_livro", 1.0 / 3)] {
                let selecao = UUID()
                drive.imagemEscolhida = (selecao, try imagemSintetica(opaca: opaca))
                let resposta = await drive.responder(.recortarImagem(selecao: selecao, x: 0, y: 0, largura: largura,
                    altura: 1, finalidade: finalidade, dono: donos[finalidade]),
                    tela: 1, janela: nil)
                guard case .dados(let dados) = resposta.resultado,
                    let id = try JSONSerialization.jsonObject(with: dados, options: .fragmentsAllowed) as? String,
                    let transferencia = UUID(uuidString: id) else { return XCTFail("recorte não iniciou") }
                let terminou = await esperar(10) { drive.transferencias[transferencia]?.etapa == .concluida }
                XCTAssertTrue(terminou, drive.transferencias[transferencia]?.falha?.codigo ?? "sem conclusão")
                let reserva = Roteiro.vistos.last { $0.caminho.hasSuffix("/pedir") }
                XCTAssertEqual(reserva?.campo("purpose"), finalidade)
                XCTAssertEqual(reserva?.campo("name"), nome, finalidade)
            }
        }
    }

    private func recortarCapa(_ drive: DriveNoMac, capaAtual: String, de tipo: DonoDaCapa.Tipo = .projeto)
        async throws -> UUID {
        let selecao = UUID()
        drive.imagemEscolhida = (selecao, try imagemSintetica())
        let visto = DonoDaCapa(tipo: tipo, id: try XCTUnwrap(UUID(uuidString: v)), versao: 3,
            capa: UUID(uuidString: capaAtual), pendente: nil)
        let livro = tipo == .livro
        let resposta = await drive.responder(.recortarImagem(selecao: selecao, x: 0, y: 0,
            largura: livro ? 1.0 / 3 : 0.625, altura: 1,
            finalidade: livro ? "capa_livro" : "capa_projeto", dono: visto), tela: 1, janela: nil)
        guard case .dados(let dados) = resposta.resultado,
            let texto = try JSONSerialization.jsonObject(with: dados, options: .fragmentsAllowed) as? String
        else { XCTFail("recorte não iniciou"); throw CancellationError() }
        return try XCTUnwrap(UUID(uuidString: texto))
    }

    /// Cada comando da capa: a versão vista e o par de cada campo, com "-" no lugar de nulo.
    private func comandosDaCapa(_ comando: String = "alterarCapaDoProjeto") -> [String] {
        Roteiro.vistos.filter { $0.campo("command") == comando }.map { pedido in
            let mudancas = pedido.objeto["changes"] as? [String: [String: Any]] ?? [:]
            let campos = mudancas.keys.sorted().map { nome in
                let par = mudancas[nome] ?? [:]
                return "\(nome) \(par["seen"] as? String ?? "-")>\(par["next"] as? String ?? "-")"
            }
            return "\((pedido.objeto["observed_version"] as? Int) ?? 0) " + campos.joined(separator: " ")
        }
    }

    private func servirCapa(semFinalizar: Bool = false) {
        var versao = 3
        Roteiro.padrao = { p in
            if p.caminho.hasSuffix("/pedir") { return .json(200, #"{"data":{"id":"\#(self.n1)","version_id":"\#(self.v)"}}"#) }
            if p.caminho.hasSuffix("/finalizar") { return semFinalizar ? .semRede : .json(200, #"{"data":{}}"#) }
            if p.campo("command") == "alterarCapaDoProjeto" {
                versao += 1
                return .json(200, Roteiro.recibo(p.campo("entity_id"), versao: versao, tipo: "projeto"))
            }
            return .semRede
        }
    }

    func testCapaDeProjetoLigaAReservaAntesDeConcluirETrocaPeloComandoDoSite() async throws {
        let drive = try await drive()
        defer { drive.encerrar() }
        servirCapa()
        let transferencia = try await recortarCapa(drive, capaAtual: n2)
        let terminou = await esperar(10) { drive.transferencias[transferencia]?.etapa == .concluida }
        XCTAssertTrue(terminou, drive.transferencias[transferencia]?.falha?.codigo ?? "sem conclusão")
        XCTAssertEqual(comandosDaCapa(), [
            "3 pending_cover_id ->\(n1)",
            "4 cover_id \(n2)>\(n1) pending_cover_id \(n1)>-",
        ])
        XCTAssertEqual(Roteiro.vistos.first { $0.caminho.hasSuffix("/pedir") }?.campo("purpose"), "capa_projeto")
        let ordem = Roteiro.vistos.compactMap { p -> String? in
            if p.caminho.hasSuffix("/finalizar") { return "finalizar" }
            return p.campo("command").isEmpty ? nil : "comando"
        }
        XCTAssertEqual(ordem, ["comando", "finalizar", "comando"])
    }

    func testCapaDeLivroSai800x1200ETrocaPeloComandoDoLivro() async throws {
        let drive = try await drive()
        defer { drive.encerrar() }
        Roteiro.padrao = { p in
            if p.caminho.hasSuffix("/pedir") { return .json(200, #"{"data":{"id":"\#(self.n1)","version_id":"\#(self.v)"}}"#) }
            if p.caminho.hasSuffix("/finalizar") { return .json(200, #"{"data":{}}"#) }
            guard p.campo("command") == "alterarCapaDoLivro" else { return .semRede }
            let versao = (p.objeto["observed_version"] as? Int ?? 0) + 1
            return .json(200, Roteiro.recibo(p.campo("entity_id"), versao: versao, tipo: "obra"))
        }
        let transferencia = try await recortarCapa(drive, capaAtual: n2, de: .livro)
        let terminou = await esperar(10) { drive.transferencias[transferencia]?.etapa == .concluida }
        XCTAssertTrue(terminou, drive.transferencias[transferencia]?.falha?.codigo ?? "sem conclusão")
        XCTAssertEqual(comandosDaCapa("alterarCapaDoLivro"), [
            "3 pending_photo_id ->\(n1)",
            "4 pending_photo_id \(n1)>- photo_id \(n2)>\(n1)",
        ])
        XCTAssertEqual(Roteiro.vistos.first { $0.caminho.hasSuffix("/pedir") }?.campo("purpose"), "capa_livro")
        XCTAssertEqual(Roteiro.vistos.filter { $0.campo("command") == "alterarCapaDoLivro" }.map { $0.campo("entity_id") },
            [v, v])
    }

    func testCapaDeLivroGuardadaParaRepetirTem800x1200() async throws {
        let drive = try await drive()
        defer { drive.encerrar() }
        Roteiro.padrao = { _ in .semRede }
        let transferencia = try await recortarCapa(drive, capaAtual: n2, de: .livro)
        _ = await esperar(10) { drive.transferencias[transferencia]?.etapa == .falhou }
        XCTAssertEqual(drive.transferencias[transferencia]?.falha?.codigo, "sem_internet")
        let arquivo = try XCTUnwrap(drive.transferencias[transferencia]?.escolha.url)
        let origem = try XCTUnwrap(CGImageSourceCreateWithURL(arquivo as CFURL, nil))
        let lados = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(origem, 0, nil) as? [CFString: Any])
        XCTAssertEqual(lados[kCGImagePropertyPixelWidth] as? Int, 800)
        XCTAssertEqual(lados[kCGImagePropertyPixelHeight] as? Int, 1200)
    }

    func testCapaDeLivroTrocadaEmOutroAparelhoViraConflito() async throws {
        let drive = try await drive()
        defer { drive.encerrar() }
        Roteiro.padrao = { p in
            if p.caminho.hasSuffix("/pedir") { return .json(200, #"{"data":{"id":"\#(self.n1)","version_id":"\#(self.v)"}}"#) }
            guard p.campo("command") == "alterarCapaDoLivro" else { return .semRede }
            return .json(200, Roteiro.conflito(p.campo("entity_id"), tipo: "obra"))
        }
        let transferencia = try await recortarCapa(drive, capaAtual: n2, de: .livro)
        _ = await esperar(10) { drive.transferencias[transferencia]?.etapa == .falhou }
        XCTAssertEqual(drive.transferencias[transferencia]?.falha?.codigo, "conflito")
        XCTAssertFalse(Roteiro.vistos.contains { $0.caminho.hasSuffix("/finalizar") })
    }

    func testRepetirDepoisDeConcluirSoTrocaACapaSemReenviar() async throws {
        let drive = try await drive()
        defer { drive.encerrar() }
        var trocas = 0
        Roteiro.padrao = { p in
            if p.caminho.hasSuffix("/pedir") { return .json(200, #"{"data":{"id":"\#(self.n1)","version_id":"\#(self.v)"}}"#) }
            if p.caminho.hasSuffix("/finalizar") { return .json(200, #"{"data":{}}"#) }
            guard p.campo("command") == "alterarCapaDoProjeto" else { return .semRede }
            trocas += 1
            return trocas == 2 ? .semRede : .json(200, Roteiro.recibo(p.campo("entity_id"), versao: 3 + trocas, tipo: "projeto"))
        }
        let transferencia = try await recortarCapa(drive, capaAtual: n2)
        _ = await esperar(10) { drive.transferencias[transferencia]?.etapa == .falhou }
        _ = await drive.responder(.repetir(transferencia: transferencia, nome: nil), tela: 1, janela: nil)
        let terminou = await esperar(10) { drive.transferencias[transferencia]?.etapa == .concluida }
        XCTAssertTrue(terminou, drive.transferencias[transferencia]?.falha?.codigo ?? "sem conclusão")
        XCTAssertEqual(Roteiro.vistos.filter { $0.caminho.hasSuffix("/finalizar") }.count, 1)
        let envelopes = Roteiro.vistos.filter { $0.campo("command") == "alterarCapaDoProjeto" }.map { $0.campo("operation_id") }
        XCTAssertEqual(envelopes.count, 3)
        XCTAssertEqual(envelopes.last, envelopes.dropLast().last, "a repetição precisa do mesmo envelope")
    }

    func testCancelarACapaQueNaoConcluiuRetiraAPendenciaDoProjeto() async throws {
        let drive = try await drive()
        defer { drive.encerrar() }
        servirCapa(semFinalizar: true)
        let transferencia = try await recortarCapa(drive, capaAtual: n2)
        let falhou = await esperar(10) { drive.transferencias[transferencia]?.etapa == .falhou }
        XCTAssertTrue(falhou)
        let resposta = await drive.responder(.cancelar(transferencia), tela: 1, janela: nil)
        guard case .dados = resposta.resultado else { return XCTFail("\(resposta.resultado)") }
        XCTAssertEqual(comandosDaCapa(), ["3 pending_cover_id ->\(n1)", "4 pending_cover_id \(n1)>-"])
    }

    func testCancelarACapaSemInternetTiraACopiaDoDisco() async throws {
        let drive = try await drive()
        defer { drive.encerrar() }
        servirCapa(semFinalizar: true)
        let transferencia = try await recortarCapa(drive, capaAtual: n2)
        _ = await esperar(10) { drive.transferencias[transferencia]?.etapa == .falhou }
        XCTAssertEqual(noDisco().arquivos, 1)
        Roteiro.padrao = { _ in .semRede }
        let resposta = await drive.responder(.cancelar(transferencia), tela: 1, janela: nil)
        guard case .falha = resposta.resultado else { return XCTFail("a retirada da reserva precisava falhar") }
        let limpou = await esperar(3) { noDisco().arquivos == 0 }
        XCTAssertTrue(limpou, "a cópia ficou no disco")
        XCTAssertEqual(drive.transferencias[transferencia]?.etapa, .cancelada)
    }

    func testTrocaDeContaComACapaPorConcluirNaoTrocaCapaDeNinguem() async throws {
        let drive = try await drive()
        defer { drive.encerrar() }
        servirCapa(semFinalizar: true)
        let transferencia = try await recortarCapa(drive, capaAtual: n2)
        _ = await esperar(10) { drive.transferencias[transferencia]?.etapa == .falhou }
        drive.invalidar()
        servirCapa()
        let resposta = await drive.responder(.repetir(transferencia: transferencia, nome: nil), tela: 1, janela: nil)
        guard case .falha = resposta.resultado else { return XCTFail("a conta seguinte retomou o envio") }
        XCTAssertEqual(comandosDaCapa(), ["3 pending_cover_id ->\(n1)"])
    }

    /// O serviço regrava a imagem ao receber e aceita guardar até 50 MB. O app só lê até 10 MB.
    func testAbrirImagemQueCresceuNoServico() async throws {
        var png = Data([137, 80, 78, 71, 13, 10, 26, 10]); png.append(Data(count: 12_000_000 - 8))
        let resumo = SHA256.hash(data: png).map { String(format: "%02x", $0) }.joined()
        let corpo = png
        Roteiro.padrao = { _ in .bytes(corpo) }
        let destino = try XCTUnwrap(DestinoDoDrive(origem: "https://objetos.exemplo.invalid", bucket: "privado"))
        let transporte = DriveTransporte(destino: destino) {
            let c = URLSessionConfiguration.ephemeral; c.protocolClasses = [Roteiro.self]; return c
        }
        do {
            try await transporte.baixar(.init(id: n1, version_id: v, url: "https://objetos.exemplo.invalid/privado/chave?x=1",
                type: .png, size: png.count, sha256: resumo, name: "tela.png"), para: pasta.appendingPathComponent("x"))
        } catch { XCTFail("recusou imagem íntegra de 12 MB: \((error as? FalhaDoDrive)?.mensagem ?? "\(error)")") }
    }

    /// 13 partes, uma a cada 5,2 s: a conexão nunca para, só é lenta (50 MB a 6 Mbit/s levam 67 s).
    func testBaixarDevagarMasSemParar() async throws {
        var pdf = Data("%PDF-1.7\n".utf8); pdf.append(Data(count: 1300 - pdf.count))
        let resumo = SHA256.hash(data: pdf).map { String(format: "%02x", $0) }.joined()
        let corpo = pdf
        Roteiro.padrao = { _ in .gotejar(corpo, partes: 13, intervalo: 5.2) }
        let destino = try XCTUnwrap(DestinoDoDrive(origem: "https://objetos.exemplo.invalid", bucket: "privado"))
        let transporte = DriveTransporte(destino: destino) {
            let c = URLSessionConfiguration.ephemeral; c.protocolClasses = [Roteiro.self]; return c
        }
        let inicio = ContinuousClock().now
        do {
            try await transporte.baixar(.init(id: n1, version_id: v, url: "https://objetos.exemplo.invalid/privado/chave?x=1",
                type: .pdf, size: pdf.count, sha256: resumo, name: "a.pdf"), para: pasta.appendingPathComponent("x"))
        } catch { XCTFail("caiu aos \(ContinuousClock().now - inicio): \(DriveNoMac.falha(error).mensagem)") }
    }

    func testFrasesDeVagaEPermissaoDoArquivoSalvo() throws {
        let f = DriveNoMac.falha(CotaDoDrive.Recusa.aguardarVaga)
        XCTAssertEqual(f.codigo, "aguarde")
        XCTAssertFalse(f.mensagem.contains("Libere espaço"))
        let origem = pasta.appendingPathComponent("conferido"), destino = pasta.appendingPathComponent("da-pessoa.pdf")
        FileManager.default.createFile(atPath: origem.path, contents: Data("%PDF-1.7".utf8), attributes: [.posixPermissions: 0o600])
        FileManager.default.createFile(atPath: destino.path, contents: Data("velho".utf8), attributes: [.posixPermissions: 0o644])
        try QuarentenaDoDrive.salvar(origem, em: destino, substituir: true)
        let modo = try FileManager.default.attributesOfItem(atPath: destino.path)[.posixPermissions] as? Int ?? 0
        XCTAssertEqual(modo, 0o644)
    }
}

private final class Roteiro: URLProtocol {
    struct Pedido { let caminho: String; let objeto: [String: Any]; func campo(_ n: String) -> String { objeto[n] as? String ?? "" } }
    enum Saida { case semRede, json(Int, String), bytes(Data), gotejar(Data, partes: Int, intervalo: Double) }
    nonisolated(unsafe) private var parou = false
    nonisolated(unsafe) static var padrao: (Pedido) -> Saida = { _ in .semRede }
    nonisolated(unsafe) static var vistos: [Pedido] = []
    private static let trava = NSLock()
    static func zerar() { vistos = []; padrao = { _ in .semRede } }
    static func recibo(_ id: String, versao: Int = 1, tipo: String = "itemDoDrive") -> String {
        montar("applied", nil, id, versao: versao, tipo: tipo)
    }
    static func recusado(_ c: String, _ id: String) -> String { montar("rejected", c, id) }
    static func conflito(_ id: String, tipo: String) -> String { montar("conflict", nil, id, tipo: tipo) }
    private static func montar(
        _ resultado: String, _ codigo: String?, _ id: String, versao aplicada: Int = 1, tipo: String = "itemDoDrive"
    ) -> String {
        let c = codigo.map { "\"\($0)\"" } ?? "null"
        let aplicado = resultado == "applied"
        let versao = aplicado ? String(aplicada) : "null"
        let numero = aplicado ? "1" : "null"
        let ultima = aplicado ? #"{"channel":"mac","at":"2026-12-26T10:00:00.000Z"}"# : "null"
        return #"{"receipt":{"contract":"sync/v1","operation_id":"44444444-4444-4444-8444-444444444444","result":"\#(resultado)","code":\#(c),"message":\#(codigo == nil ? "null" : "\"x\""),"entity_type":"\#(tipo)","entity_id":"\#(id)","version":\#(versao),"change_number":\#(numero),"last_change":\#(ultima),"conflicts":[],"recorded_at":"2026-12-26T10:00:00.000Z"}}"#
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        var dados = request.httpBody ?? Data()
        if let fluxo = request.httpBodyStream {
            fluxo.open(); defer { fluxo.close() }
            var b = [UInt8](repeating: 0, count: 4096)
            while case let n = fluxo.read(&b, maxLength: b.count), n > 0 { dados.append(contentsOf: b[..<n]) }
        }
        let p = Pedido(caminho: request.url?.path ?? "", objeto: (try? JSONSerialization.jsonObject(with: dados)) as? [String: Any] ?? [:])
        let saida: Saida = Self.trava.withLock {
            Self.vistos.append(p)
            if p.caminho == "/api/entrar" { return .json(200, #"{"data":{"conta":"conta-a"}}"#) }
            return Self.padrao(p)
        }
        switch saida {
        case .semRede: client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
        case .json(let status, let texto): responder(status, Data(texto.utf8))
        case .bytes(let d): responder(200, d)
        case .gotejar(let d, let partes, let intervalo):
            let r = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1",
                headerFields: ["Content-Length": String(d.count)])!
            client?.urlProtocol(self, didReceive: r, cacheStoragePolicy: .notAllowed)
            nonisolated(unsafe) let eu = self
            Thread.detachNewThread {
                let passo = d.count / partes
                for i in 0..<partes {
                    Thread.sleep(forTimeInterval: intervalo)
                    if eu.parou { return }
                    eu.client?.urlProtocol(eu, didLoad: d.subdata(in: i * passo..<(i + 1) * passo))
                }
                eu.client?.urlProtocolDidFinishLoading(eu)
            }
        }
    }
    private func responder(_ status: Int, _ corpo: Data) {
        let r = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1",
            headerFields: ["Content-Length": String(corpo.count)])!
        client?.urlProtocol(self, didReceive: r, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: corpo)
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() { parou = true }
}
