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
            "thumbnail": "data:image/jpeg;base64," + imagem.miniatura.base64EncodedString()] as [String: Any]
    }

    func recortarImagem(_ id: UUID, x: Double, y: Double, largura: Double, altura: Double,
        finalidade: String, projeto: CapaDoProjeto?, tela: Int, geracao atual: UUID) async throws -> String {
        guard let escolhida = imagemEscolhida, escolhida.id == id, transferencias.count < 40,
            ["foto_perfil", "capa_painel", "capa_projeto"].contains(finalidade),
            (finalidade == "capa_projeto") == (projeto != nil),
            finalidade != "foto_perfil" ||
                abs(largura * Double(escolhida.imagem.largura) - altura * Double(escolhida.imagem.altura)) <= 1
        else { throw FalhaDoDrive.invalido }
        guard finalidade != "capa_painel" || largura * Double(escolhida.imagem.largura) >= 1224 else {
            throw FalhaDoDrive.escolha
        }
        // A capa de projeto sai no mesmo tamanho que o site manda.
        let dados = try escolhida.imagem.recortar(x: x, y: y, largura: largura, altura: altura,
            saida: finalidade == "capa_projeto" ? (1000, 800) : nil)
        guard dados.count <= ImagemParaRecorte.limiteDeBytes else { throw FalhaDoDrive.escolha }
        let cota = try await cota()
        let reserva = try await Task.detached { try cota.reservar(bytes: dados.count, paraCopiar: false) }.value
        do {
            try conferirGeracao(atual)
            guard imagemEscolhida?.id == id else { throw FalhaDoDrive.invalido }
            try dados.write(to: reserva.arquivo, options: .atomic)
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: reserva.arquivo.path)
            let tipo: TipoDoDrive = dados.starts(with: [0x89, 0x50, 0x4E, 0x47]) ? .png : .jpeg
            let escolha = Escolha(url: reserva.arquivo, nome: "imagem.\(tipo.extensao)", tipo: tipo, tamanho: dados.count,
                identidade: try CopiaDoDrive.identificar(reserva.arquivo), vence: relogio.now + .seconds(600))
            let envio = EnvioNativoDoDrive(escolha: escolha, pasta: nil, item: nil, nome: nil)
            envio.finalidade = finalidade
            envio.capa = projeto.map(CapaEmTroca.init)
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
        let previa = try await Task.detached(priority: .utility) {
            try ImagemParaRecorte(dados: Data(contentsOf: reserva.arquivo),
                limiteDeEntrada: TipoDoDrive.limiteDoArquivoGuardado).previa()
        }.value
        try conferirGeracao(atual)
        return previa
    }
}
