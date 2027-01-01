import AppKit
import CryptoKit
import Foundation
import ShellKit

extension DriveNoMac {
    func descartarImagem() {
        prazoDaImagem?.cancel()
        prazoDaImagem = nil
        imagemEscolhida = nil
        versaoDaImagem = UUID()
    }

    func escolherImagem(janela: NSWindow?, geracao atual: UUID) async throws -> Any {
        descartarImagem()
        let versao = versaoDaImagem
        let escolhidos = try await escolher(varios: false, janela: janela, geracao: atual, somenteImagens: true)
        guard let primeira = escolhidos.first, let texto = primeira["id"] as? String,
            let id = UUID(uuidString: texto), let escolha = escolhas.removeValue(forKey: id)
        else { return NSNull() }
        guard escolha.tipo != .pdf, escolha.tamanho <= ImagemParaRecorte.limiteDeBytes else {
            throw FalhaDoDrive.escolha
        }
        let cota = try await cota()
        let tamanho = escolha.tamanho
        let reserva = try await Task.detached {
            try cota.reservar(bytes: tamanho, paraCopiar: true)
        }.value
        _ = try await CopiaDoDrive.copiar(de: escolha.url, para: reserva.arquivo, tamanho: escolha.tamanho,
            tipo: escolha.tipo, identidade: escolha.identidade, conferirTipo: true,
            aoEncerrarSemCopia: { cota.devolver(reserva) })
        defer { cota.devolver(reserva) }
        try conferirGeracao(atual)
        let imagem = try await Task.detached(priority: .utility) {
            try ImagemParaRecorte(dados: Data(contentsOf: reserva.arquivo))
        }.value
        try conferirGeracao(atual)
        guard versaoDaImagem == versao else { throw FalhaDoDrive.invalido }
        let idDaImagem = UUID()
        imagemEscolhida = (idDaImagem, imagem)
        prazoDaImagem = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(600)) } catch { return }
            guard let self, self.imagemEscolhida?.id == idDaImagem else { return }
            self.descartarImagem()
        }
        return ["id": idDoDrive(idDaImagem), "width": imagem.largura, "height": imagem.altura,
            "thumbnail": ImagemParaRecorte.emURL(imagem.miniatura)] as [String: Any]
    }

    func recortarImagem(_ id: UUID, x: Double, y: Double, largura: Double, altura: Double,
        finalidade: String, dono: DonoDaCapa?, tela: Int, geracao atual: UUID) async throws -> String {
        guard let escolhida = imagemEscolhida, escolhida.id == id, transferencias.count < 40,
            ["foto_perfil", "capa_painel", "capa_projeto", "capa_livro"].contains(finalidade),
            ["capa_projeto", "capa_livro"].contains(finalidade) == (dono != nil),
            dono.map({ $0.tipo.finalidade == finalidade }) ?? true,
            finalidade != "foto_perfil" ||
                abs(largura * Double(escolhida.imagem.largura) - altura * Double(escolhida.imagem.altura)) <= 1
        else { throw FalhaDoDrive.invalido }
        guard finalidade != "capa_painel" || largura * Double(escolhida.imagem.largura) >= 1224 else {
            throw FalhaDoDrive.escolha
        }
        // Os lados e a largura mínima de cada finalidade no serviço; as capas de projeto e de
        // livro saem no tamanho que o site manda.
        let saida: (Int, Int)? = switch dono?.tipo {
        case .projeto: (1000, 800)
        case .livro: (800, 1200)
        case nil: nil
        }
        let dados = try escolhida.imagem.recortar(x: x, y: y, largura: largura, altura: altura,
            saida: saida,
            ladoMaximo: finalidade == "foto_perfil" ? 1024 : 4096,
            larguraMinima: finalidade == "capa_painel" ? 1224 : 1)
        guard dados.count <= ImagemParaRecorte.limiteDeBytes else { throw FalhaDoDrive.escolha }
        let cota = try await cota()
        let reserva = try await Task.detached { try cota.reservar(bytes: dados.count, paraCopiar: false) }.value
        do {
            try conferirGeracao(atual)
            guard imagemEscolhida?.id == id else { throw FalhaDoDrive.invalido }
            try dados.write(to: reserva.arquivo, options: .atomic)
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: reserva.arquivo.path)
            let tipo = ImagemParaRecorte.tipo(de: dados)
            let escolha = Escolha(url: reserva.arquivo, nome: "imagem.\(tipo.extensao)", tipo: tipo, tamanho: dados.count,
                identidade: try CopiaDoDrive.identificar(reserva.arquivo), vence: relogio.now + .seconds(600))
            let envio = EnvioNativoDoDrive(escolha: escolha, pasta: nil, item: nil, nome: nil)
            envio.finalidade = finalidade
            envio.capa = dono.map(CapaEmTroca.init)
            if finalidade == "capa_painel" { envio.miniatura = try ImagemParaRecorte(dados: dados).miniatura }
            envio.copia = (cota, reserva, SHA256.hash(data: dados).map { String(format: "%02x", $0) }.joined())
            transferencias[envio.id] = envio
            descartarImagem()
            iniciar(envio, tela: tela)
            return idDoDrive(envio.id)
        } catch {
            cota.devolver(reserva)
            throw error
        }
    }
    func guardarMiniaturaConcluida(_ envio: EnvioNativoDoDrive) {
        guard envio.finalidade == "capa_painel", let objeto = envio.item, let dados = envio.miniatura else { return }
        let id = envio.id
        miniaturasConcluidas[id] = (objeto, dados)
        envio.miniatura = nil
        prazosDeMiniaturas[id] = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(600)) } catch { return }
            self?.miniaturasConcluidas.removeValue(forKey: id)
            self?.prazosDeMiniaturas.removeValue(forKey: id)
        }
    }

    /// A casca usa a miniatura sem passá-la pela página e só para o objeto concluído.
    package func miniaturaDaCapa(transferencia: UUID, objeto: UUID) -> Data? {
        guard let miniatura = miniaturasConcluidas[transferencia], miniatura.objeto == objeto else { return nil }
        return miniatura.dados
    }

    func lerMiniatura(_ id: UUID, tela: Int, geracao atual: UUID) async throws -> String {
        let arquivo = try await leitura(id, tela: tela)
        guard arquivo.type != .pdf, arquivo.size <= TipoDoDrive.limiteDoArquivoGuardado else { throw FalhaDoDrive.integridade }
        let cota = try await cota()
        let tamanho = arquivo.size
        let reserva = try await Task.detached { try cota.reservar(bytes: tamanho, paraCopiar: false) }.value
        defer { cota.devolver(reserva) }
        try conferirGeracao(atual)
        try await transporte.baixar(arquivo, para: reserva.arquivo)
        try conferirGeracao(atual)
        let miniatura = try await Task.detached(priority: .utility) {
            try ImagemParaRecorte(dados: Data(contentsOf: reserva.arquivo),
                limiteDeEntrada: TipoDoDrive.limiteDoArquivoGuardado).miniatura
        }.value
        try conferirGeracao(atual)
        return ImagemParaRecorte.emURL(miniatura)
    }
}
