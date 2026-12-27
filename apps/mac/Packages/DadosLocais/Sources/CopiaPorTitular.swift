import CryptoKit
import Darwin
import Foundation

/// Chamadas injetadas por quem monta o app. A mesma instância de Chaveiro coordena toda a
/// interação com o sistema, inclusive quando a pessoa pede para abrir o item.
public struct ChavesDaCopia {
    let ler: (String) throws -> Data?
    let abrir: (String) throws -> Data?
    let guardar: (Data, String) throws -> Void
    let apagar: (String) throws -> Void
    let nomes: () throws -> [String]

    public init(
        ler: @escaping (String) throws -> Data?,
        abrir: @escaping (String) throws -> Data?,
        guardar: @escaping (Data, String) throws -> Void,
        apagar: @escaping (String) throws -> Void,
        nomes: @escaping () throws -> [String]
    ) {
        self.ler = ler
        self.abrir = abrir
        self.guardar = guardar
        self.apagar = apagar
        self.nomes = nomes
    }
}

/// A abertura silenciosa foi recusada pelo sistema. Só um gesto da pessoa pode perguntar.
public enum FalhaAoLerChaveDaCopia: Error { case acessoRecusado }

public enum FalhaDaCopia: Error {
    case titularInvalido
    case titularDaCopiaIncorreto
    case geracaoInvalida
    case apontadorDoPreparoDanificado
    case chaveAusente(pendencias: Int?)
    case chaveRecusada(nome: String, pendencias: Int?)
    case chaveInvalida
    case recargaIncompleta
    case cargaDanificada
    case exclusaoEmAndamento
}

public struct GeracaoDaCopia: Sendable {
    fileprivate let id: UUID
    fileprivate let titular: String
    fileprivate let pasta: URL
    fileprivate let chave: SymmetricKey

    private var arquivoDaCopia: URL { pasta.appendingPathComponent("copia.sqlite") }
    private var arquivoDeReparo: URL { pasta.appendingPathComponent("reparo.sqlite") }

    var existe: Bool { FileManager.default.fileExists(atPath: pasta.path) }

    private var contextoDosPrevistos: Data { Data("previstos\u{0}\(titular)".utf8) }

    func selarPrevistos(_ dados: Data) throws -> Data {
        guard let selado = try AES.GCM.seal(dados, using: chave, authenticating: contextoDosPrevistos).combined
        else { throw FalhaDaCopia.geracaoInvalida }
        return selado
    }

    func abrirPrevistos(_ selado: Data) throws -> Data {
        try AES.GCM.open(AES.GCM.SealedBox(combined: selado), using: chave, authenticating: contextoDosPrevistos)
    }

    public func abrirCopia() throws -> BancoLocal {
        try BancoLocal(arquivo: arquivoDaCopia, titular: titular, chave: chave, tabela: .copia, criarPasta: false)
    }

    var temReparo: Bool { FileManager.default.fileExists(atPath: arquivoDeReparo.path) }

    func abrirReparo() throws -> BancoLocal {
        try BancoLocal(arquivo: arquivoDeReparo, titular: titular, chave: chave, tabela: .copia, criarPasta: false)
    }

    func descartarReparo() throws {
        for arquivo in [arquivoDeReparo, pasta.appendingPathComponent("reparo.sqlite-journal")] {
            do {
                try FileManager.default.removeItem(at: arquivo)
            } catch let falha as CocoaError where falha.code == .fileNoSuchFile {}
        }
    }

    // O banco em reparo gravou a última página antes da troca. O rename no mesmo diretório
    // publica o arquivo inteiro, sem mover ou abrir o das pendências.
    func publicarReparo() throws {
        if Darwin.rename(arquivoDeReparo.path, arquivoDaCopia.path) != 0 {
            throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
        }
    }

    func abrirArmazemDoMotor(criar: Bool) throws -> BancoLocal {
        let arquivo = pasta.appendingPathComponent("motor.sqlite")
        if !criar, !FileManager.default.fileExists(atPath: arquivo.path) {
            throw FalhaDaCopia.recargaIncompleta
        }
        return try BancoLocal(arquivo: arquivo, titular: titular, chave: chave, tabela: .motor, criarPasta: false)
    }

    public func abrirPendencias() throws -> BancoLocal {
        try BancoLocal(arquivo: pasta.appendingPathComponent("pendencias.sqlite"),
                       titular: titular, chave: chave, tabela: .pendencias, criarPasta: false)
    }
}

/// O estado ativo é um identificador opaco. Preparar outra geração nunca modifica os arquivos
/// antigos. A mudança de geração só se publica depois de uma leitura bem-sucedida.
public enum RecusaDaCopia: String, Sendable {
    case semSessao = "sem_sessao"
    case aceitePendente = "aceite_pendente"
    case contaSuspensa = "conta_suspensa"
    case contaExcluida = "conta_excluida"
    case appDesatualizado = "app_desatualizado"
}

public struct CopiaPorTitular {
    public let titular: String
    private let pasta: URL
    private let chaves: ChavesDaCopia

    public init(pasta: URL, titular: String, chaves: ChavesDaCopia) throws {
        guard titular.utf8.count <= 64, titular.range(of: #"\A[A-Za-z0-9_-]+\z"#, options: .regularExpression) != nil else {
            throw FalhaDaCopia.titularInvalido
        }
        self.titular = titular
        self.pasta = pasta.appendingPathComponent(Self.nomeDaPasta(titular), isDirectory: true)
        self.chaves = chaves
        try trazerPastaAntiga(de: pasta)
    }

    /// A pasta não leva o identificador da conta: quem lista o disco não o lê.
    static func nomeDaPasta(_ titular: String) -> String {
        SHA256.hash(data: Data("copia\u{0}\(titular)".utf8)).map { String(format: "%02x", $0) }.joined()
    }

    /// Cópia criada antes, com o identificador no nome: muda de nome inteira, com a fila junto.
    private func trazerPastaAntiga(de raiz: URL) throws {
        let arquivos = FileManager.default
        for (antiga, atual) in [(titular, pasta), (titular + ".excluindo", emExclusao)] {
            let origem = raiz.appendingPathComponent(antiga, isDirectory: true)
            guard arquivos.fileExists(atPath: origem.path), !arquivos.fileExists(atPath: atual.path)
            else { continue }
            try arquivos.moveItem(at: origem, to: atual)
        }
    }

    private var emExclusao: URL {
        pasta.deletingLastPathComponent()
            .appendingPathComponent(Self.nomeDaPasta(titular) + ".excluindo", isDirectory: true)
    }
    public var nomeDoFuso: String { "fuso." + titular }

    private var arquivoDaRecusa: URL { pasta.appendingPathComponent("recusa-do-servico") }
    private var arquivoDosPrevistos: URL { pasta.appendingPathComponent("alertas-previstos") }

    /// A relação dos alertas previstos, cifrada com a chave da cópia e presa à conta. Fica na
    /// pasta dela: sai na saída junto com o resto.
    public func guardarPrevistos(_ dados: Data) throws {
        guard !FileManager.default.fileExists(atPath: emExclusao.path), let geracao = try abrir(), geracao.existe
        else { return }
        try geracao.selarPrevistos(dados).write(to: arquivoDosPrevistos, options: .atomic)
    }

    /// Nulo quando não há, ou quando não é desta conta e desta chave.
    public func previstos() -> Data? {
        guard let selado = try? Data(contentsOf: arquivoDosPrevistos), let geracao = try? abrir() else { return nil }
        return try? geracao.abrirPrevistos(selado)
    }

    public func apagarPrevistos() {
        try? FileManager.default.removeItem(at: arquivoDosPrevistos)
    }

    public func recusaDoServico() throws -> RecusaDaCopia? {
        guard let dados = try lerApontador(arquivoDaRecusa) else { return nil }
        guard let recusa = RecusaDaCopia(rawValue: String(decoding: dados, as: UTF8.self))
        else { throw FalhaDaCopia.geracaoInvalida }
        return recusa
    }

    public func guardarRecusaDoServico(_ recusa: RecusaDaCopia) throws {
        guard !FileManager.default.fileExists(atPath: emExclusao.path) else {
            throw FalhaDaCopia.exclusaoEmAndamento
        }
        try criarPastaDaCopia(pasta)
        try Data(recusa.rawValue.utf8).write(to: arquivoDaRecusa, options: .atomic)
    }

    public func limparRecusaDoServico() throws {
        do { try FileManager.default.removeItem(at: arquivoDaRecusa) }
        catch let falha as CocoaError where [.fileNoSuchFile, .fileReadNoSuchFile].contains(falha.code) {}
    }

    /// Sem o serviço responder por este tempo, o que está no Mac deixa de ser mostrado.
    public static let prazoSemContato: TimeInterval = 30 * 24 * 60 * 60

    private struct Contato: Codable {
        /// A última resposta do serviço, e o maior instante que este Mac já mostrou desde então.
        var resposta: Date
        var visto: Date
    }

    private var arquivoDoContato: URL { pasta.appendingPathComponent("contato") }

    /// O serviço respondeu agora: o prazo recomeça.
    public func registrarContato(_ agora: Date) throws {
        try guardar(Contato(resposta: agora, visto: agora))
    }

    /// O relógio do Mac pode voltar: a conta usa o maior instante já visto. Sem anotação, o prazo
    /// começa agora; anotação ilegível conta como vencida.
    public func prazoVenceu(_ agora: Date) -> Bool {
        do {
            guard let dados = try lerApontador(arquivoDoContato) else {
                try? registrarContato(agora)
                return false
            }
            var contato = try JSONDecoder().decode(Contato.self, from: dados)
            // Uma gravação por minuto basta, e não uma por leitura.
            if agora.timeIntervalSince(contato.visto) > 60 {
                contato.visto = agora
                try? guardar(contato)
            }
            return max(agora, contato.visto).timeIntervalSince(contato.resposta) >= Self.prazoSemContato
        } catch {
            return true
        }
    }

    /// Limite da leitura compartilhada: sem anotação íntegra, nada é publicado fora da cópia.
    public func vencimentoDoContato(_ agora: Date) -> Date? {
        guard !prazoVenceu(agora), let dados = try? lerApontador(arquivoDoContato),
              let contato = try? JSONDecoder().decode(Contato.self, from: dados) else { return nil }
        let limite = contato.resposta.addingTimeInterval(Self.prazoSemContato)
        return max(agora, contato.visto) < limite ? limite : nil
    }

    private func guardar(_ contato: Contato) throws {
        guard !FileManager.default.fileExists(atPath: emExclusao.path) else {
            throw FalhaDaCopia.exclusaoEmAndamento
        }
        try criarPastaDaCopia(pasta)
        try JSONEncoder().encode(contato).write(to: arquivoDoContato, options: .atomic)
    }

    private var ativa: URL { pasta.appendingPathComponent("atual") }
    private var emPreparo: URL { pasta.appendingPathComponent("em-preparo") }
    private func nome(_ id: UUID) -> String { titular + "." + id.uuidString }
    private func pastaDaGeracao(_ id: UUID) -> URL {
        pasta.appendingPathComponent(id.uuidString, isDirectory: true)
    }

    public func abrir(perguntando: Bool = false) throws -> GeracaoDaCopia? {
        if FileManager.default.fileExists(atPath: emExclusao.path) { throw FalhaDaCopia.exclusaoEmAndamento }
        guard let id = try lerGeracao(ativa) else { return nil }
        let geracao = try abrirGeracao(id, perguntando: perguntando)
        recolherSubstituidas(publicada: id)
        return geracao
    }

    struct IdentidadeDoPreparo: Equatable {
        let diretorio: UInt64
        let criacao: Date?
        let ativa: Data?
        let emPreparo: Data?
    }

    // A espera pode atravessar a saída e uma nova entrada do mesmo titular. Mesmo com um
    // apontador danificado, o diretório e seus apontadores identificam o preparo que esperou.
    func identidadeDoPreparo() throws -> IdentidadeDoPreparo? {
        let arquivos = FileManager.default
        guard !arquivos.fileExists(atPath: emExclusao.path), arquivos.fileExists(atPath: pasta.path) else { return nil }
        let atributos = try arquivos.attributesOfItem(atPath: pasta.path)
        guard let numero = (atributos[.systemFileNumber] as? NSNumber)?.uint64Value
        else { throw FalhaDaCopia.geracaoInvalida }
        return try IdentidadeDoPreparo(diretorio: numero, criacao: atributos[.creationDate] as? Date,
                                       ativa: lerApontador(ativa), emPreparo: lerApontador(emPreparo))
    }

    private func lerApontador(_ arquivo: URL) throws -> Data? {
        do {
            return try Data(contentsOf: arquivo)
        } catch let falha as CocoaError where [.fileNoSuchFile, .fileReadNoSuchFile].contains(falha.code) {
            return nil
        }
    }

    private func lerGeracao(_ arquivo: URL, aceitarVazio: Bool = false) throws -> UUID? {
        guard let dados = try lerApontador(arquivo) else { return nil }
        if aceitarVazio && dados.isEmpty { return nil }
        guard let texto = String(data: dados, encoding: .utf8), let id = UUID(uuidString: texto) else {
            throw arquivo == emPreparo ? FalhaDaCopia.apontadorDoPreparoDanificado : FalhaDaCopia.geracaoInvalida
        }
        return id
    }

    private func abrirGeracao(_ id: UUID, perguntando: Bool) throws -> GeracaoDaCopia {
        let obter = perguntando ? chaves.abrir : chaves.ler
        let dados: Data
        do {
            guard let lida = try obter(nome(id)) else {
                throw FalhaDaCopia.chaveAusente(pendencias: contarPendencias(id))
            }
            dados = lida
        } catch FalhaAoLerChaveDaCopia.acessoRecusado {
            throw FalhaDaCopia.chaveRecusada(nome: nome(id), pendencias: contarPendencias(id))
        }
        guard dados.count == 32 else { throw FalhaDaCopia.chaveInvalida }
        return GeracaoDaCopia(id: id, titular: titular, pasta: pastaDaGeracao(id), chave: SymmetricKey(data: dados))
    }

    public func pendenciasGuardadas() -> Int? {
        guard let conteudo = try? FileManager.default.contentsOfDirectory(at: pasta, includingPropertiesForKeys: nil)
        else { return FileManager.default.fileExists(atPath: pasta.path) ? nil : 0 }
        var total = 0
        for item in conteudo {
            guard let id = UUID(uuidString: item.lastPathComponent) else { continue }
            guard let linhas = contarPendencias(id) else { return nil }
            total += linhas
        }
        return total
    }

    private func contarPendencias(_ id: UUID) -> Int? {
        let geracao = pastaDaGeracao(id)
        let pendencias = geracao.appendingPathComponent("pendencias.sqlite")
        let motor = geracao.appendingPathComponent("motor.sqlite")
        guard let antigas = contar(arquivo: pendencias), let novas = contar(arquivo: motor, motor: true)
        else { return nil }
        return antigas + novas
    }

    private func contar(arquivo: URL, motor: Bool = false) -> Int? {
        do {
            let atributos = try FileManager.default.attributesOfItem(atPath: arquivo.path)
            guard atributos[.type] as? FileAttributeType == .typeRegular else { return nil }
            return try BancoLocal.contar(arquivo: arquivo, soFilaDoMotor: motor)
        } catch let falha as CocoaError where [.fileNoSuchFile, .fileReadNoSuchFile].contains(falha.code) {
            return 0
        } catch {
            return nil
        }
    }

    /// Só o chamador que obteve a escolha explícita da pessoa pode pedir uma chave de recuperação.
    public func perdeuCopiaPublicada() throws -> Bool {
        guard let id = try lerGeracao(ativa) else { return false }
        return !FileManager.default.fileExists(atPath: pastaDaGeracao(id).path)
    }

    public func preparar(recuperando: Bool = false) throws -> GeracaoDaCopia {
        let arquivos = FileManager.default
        if arquivos.fileExists(atPath: emExclusao.path) {
            try excluirConfirmada()
            throw FalhaDaCopia.exclusaoEmAndamento
        }
        let publicada = try lerGeracao(ativa, aceitarVazio: recuperando)
        recolherSubstituidas(publicada: publicada)
        var preparoSubstituido: UUID?
        if let anterior = try lerGeracao(emPreparo), anterior != publicada {
            do {
                return try retomarGeracaoPreparada(anterior)
            } catch FalhaDaCopia.chaveAusente where recuperando {
                // A pessoa autorizou preparar outra chave e manter a geração antiga.
            } catch FalhaDaCopia.chaveInvalida where recuperando {
            } catch FalhaDaCopia.chaveRecusada where recuperando {}
            preparoSubstituido = anterior
        }
        if !recuperando {
            // Uma leitura recusada, uma chave ausente ou uma geração órfã precisam de tratamento
            // explícito. A abertura normal não substitui chaves nem apaga arquivos.
            if let existente = try abrir() {
                // A autorização está no apontador e na chave. Abrir o SQLite continua sem criar pasta.
                return existente.existe ? existente : try retomarGeracaoPreparada(existente.id)
            }
            if arquivos.fileExists(atPath: pasta.path) {
                let conteudo = try arquivos.contentsOfDirectory(at: pasta, includingPropertiesForKeys: nil)
                    .filter {
                        ![arquivoDaRecusa.lastPathComponent, arquivoDoContato.lastPathComponent,
                          arquivoDosPrevistos.lastPathComponent]
                            .contains($0.lastPathComponent)
                    }
                if !conteudo.isEmpty { return try retomarCriacao(conteudo) }
                let nomes = try nomesDasChaves()
                if nomes.count == 1, let nome = nomes.first, let id = idDaChave(nome) {
                    let geracao = try retomarGeracaoPreparada(id)
                    try apontarPreparo(id)
                    return geracao
                }
            }
        }

        // A recuperação permite trocar chave ausente ou inválida. Uma falha para ler o Chaveiro
        // ainda precisa chegar a quem chamou.
        if recuperando, let publicada {
            do {
                _ = try abrirGeracao(publicada, perguntando: false)
            } catch FalhaDaCopia.chaveAusente {
            } catch FalhaDaCopia.chaveInvalida {
            } catch FalhaDaCopia.chaveRecusada {}
        }
        return try criarGeracao(substituindo: preparoSubstituido, publicada: publicada)
    }

    // O apontador inválido não autoriza apagar uma geração. Com uma geração identificável,
    // o reparo usa a chave dela e deixa os dois bancos originais no lugar até conferir a carga.
    func refazerApontadorDoPreparo(recuperando: Bool) throws -> GeracaoDaCopia {
        do {
            return try repararApontador(aceitarAtivaVazia: recuperando)
        } catch FalhaDaCopia.chaveAusente where recuperando {
            return try criarGeracao()
        } catch FalhaDaCopia.chaveInvalida where recuperando {
            return try criarGeracao()
        } catch FalhaDaCopia.chaveRecusada where recuperando {
            return try criarGeracao()
        }
    }

    private func repararApontador(aceitarAtivaVazia: Bool) throws -> GeracaoDaCopia {
        let geracao: GeracaoDaCopia
        if let publicada = try lerGeracao(ativa, aceitarVazio: aceitarAtivaVazia) {
            geracao = try abrirGeracao(publicada, perguntando: false)
        } else {
            let diretorios = try FileManager.default.contentsOfDirectory(at: pasta, includingPropertiesForKeys: nil)
            let geracoes = diretorios.filter { UUID(uuidString: $0.lastPathComponent) != nil }
            if geracoes.count == 1, let diretorio = geracoes.first, let id = UUID(uuidString: diretorio.lastPathComponent) {
                let atributos = try diretorio.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
                guard atributos.isDirectory == true, atributos.isSymbolicLink == false
                else { throw FalhaDaCopia.geracaoInvalida }
                geracao = try retomarGeracaoPreparada(id)
            } else {
                return try criarGeracao()
            }
        }
        // Se o processo parar depois do apontador, o arquivo marca de onde retomar.
        if !geracao.temReparo { _ = try geracao.abrirReparo() }
        try apontarPreparo(geracao.id)
        return geracao
    }

    private func criarGeracao(substituindo preparo: UUID? = nil, publicada: UUID? = nil) throws -> GeracaoDaCopia {
        let id = UUID()
        guard try chaves.ler(nome(id)) == nil else { throw FalhaDaCopia.geracaoInvalida }
        try criarPastaDaCopia(pasta)
        let chave = SymmetricKey(size: .bits256)
        try chaves.guardar(chave.withUnsafeBytes { Data($0) }, nome(id))
        if let preparo {
            let marcador = pasta.appendingPathComponent(Self.prefixoDoPreparoSubstituido + preparo.uuidString)
            try Data().write(to: marcador, options: .atomic)
        }
        // Com apontador e chave gravados, a próxima abertura consegue criar o diretório que faltou.
        try apontarPreparo(id)
        let diretorio = pastaDaGeracao(id)
        try criarPastaDaCopia(diretorio)
        if preparo != nil { recolherSubstituidas(publicada: publicada) }
        return GeracaoDaCopia(id: id, titular: titular, pasta: diretorio, chave: chave)
    }

    /// O único diretório vazio pode ter sido criado antes de o apontador chegar ao disco.
    private func retomarCriacao(_ conteudo: [URL]) throws -> GeracaoDaCopia {
        guard conteudo.count == 1, let diretorio = conteudo.first,
            let id = UUID(uuidString: diretorio.lastPathComponent)
        else { throw FalhaDaCopia.geracaoInvalida }
        let atributos = try diretorio.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
        guard atributos.isDirectory == true, atributos.isSymbolicLink == false,
            try FileManager.default.contentsOfDirectory(atPath: diretorio.path).isEmpty
        else { throw FalhaDaCopia.geracaoInvalida }
        let retomada = try retomarGeracaoPreparada(id)
        var raiz = pasta
        try excluirDoBackup(&raiz)
        try apontarPreparo(id)
        return retomada
    }

    private func retomarGeracaoPreparada(_ id: UUID) throws -> GeracaoDaCopia {
        let geracao = try abrirGeracao(id, perguntando: false)
        try criarPastaDaCopia(geracao.pasta)
        return geracao
    }

    private func criarPastaDaCopia(_ caminho: URL) throws {
        var diretorio = caminho
        try FileManager.default.createDirectory(at: diretorio, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        try excluirDoBackup(&diretorio)
    }

    private func apontarPreparo(_ id: UUID) throws {
        try Data(id.uuidString.utf8).write(to: emPreparo, options: .atomic)
    }

    public func publicar(_ geracao: GeracaoDaCopia) throws {
        guard geracao.titular == titular, geracao.pasta == pastaDaGeracao(geracao.id)
        else { throw FalhaDaCopia.geracaoInvalida }
        guard FileManager.default.fileExists(atPath: geracao.pasta.appendingPathComponent("copia.sqlite").path),
              try ArmazemDaCopia(banco: geracao.abrirCopia()).ler().conferida
        else { throw FalhaDaCopia.recargaIncompleta }
        try publicarApontador(geracao.id)
    }

    public func publicarMotor(_ geracao: GeracaoDaCopia, horaConferida: String?) throws {
        guard let horaConferida, !horaConferida.isEmpty,
              geracao.titular == titular, geracao.pasta == pastaDaGeracao(geracao.id)
        else { return }
        try publicarApontador(geracao.id)
    }

    private func publicarApontador(_ id: UUID) throws {
        // Só um preparo conferido e apontado em `em-preparo` pode preencher o ponteiro vazio.
        let anterior = try lerGeracao(ativa, aceitarVazio: true)
        if anterior != id {
            let esperada = try lerGeracao(emPreparo)
            guard id == esperada else { throw FalhaDaCopia.geracaoInvalida }
            // O marcador sobrevive à troca do apontador. Até a troca, a geração anterior
            // continua protegida como a publicada.
            if let anterior {
                let marcador = pasta.appendingPathComponent(Self.prefixoDaLimpeza + anterior.uuidString)
                try Data().write(to: marcador, options: .atomic)
            }
            try Data(id.uuidString.utf8).write(to: ativa, options: .atomic)
        }
        recolherSubstituidas(publicada: id)
    }

    private static let prefixoDaLimpeza = "substituida."
    private static let prefixoDoPreparoSubstituido = "preparo-substituido."

    private func recolherSubstituidas(publicada: UUID?) {
        let arquivos = FileManager.default
        guard let conteudo = try? arquivos.contentsOfDirectory(at: pasta, includingPropertiesForKeys: nil)
        else { return }
        let reservada: UUID?
        do { reservada = try lerGeracao(emPreparo) }
        catch { return }
        for marcador in conteudo {
            let nomeDoMarcador = marcador.lastPathComponent
            let eraPreparo = nomeDoMarcador.hasPrefix(Self.prefixoDoPreparoSubstituido)
            let prefixo = eraPreparo ? Self.prefixoDoPreparoSubstituido : Self.prefixoDaLimpeza
            guard (eraPreparo || publicada != nil), nomeDoMarcador.hasPrefix(prefixo),
                let id = UUID(uuidString: String(nomeDoMarcador.dropFirst(prefixo.count))),
                id != publicada, id != reservada, contarPendencias(id) == 0
            else { continue }
            do {
                // Um preparo dispensado conserva o diretório enquanto o Chaveiro recusa a remoção.
                if eraPreparo { try chaves.apagar(nome(id)) }
                do { try arquivos.removeItem(at: pastaDaGeracao(id)) }
                catch let falha as CocoaError where [.fileNoSuchFile, .fileReadNoSuchFile].contains(falha.code) {}
                if !eraPreparo { try chaves.apagar(nome(id)) }
                try arquivos.removeItem(at: marcador)
            } catch {
                // Continua na próxima abertura, inclusive se apenas a chave ficou para trás.
            }
        }
    }

    /// Recebe a escolha da pessoa antes de destruir itens ou arquivos.
    @discardableResult
    public func sair(confirmar: (Int?) -> Bool) throws -> Bool {
        guard confirmar(pendenciasGuardadas()) else { return false }
        try excluirConfirmada()
        return true
    }

    /// Chamado após a confirmação de descarte ou a resposta definitiva do serviço.
    /// O nome separado impede abrir a cópia se a remoção do Chaveiro precisar de nova tentativa.
    public func excluirConfirmada() throws {
        let arquivos = FileManager.default
        if arquivos.fileExists(atPath: pasta.path) {
            try arquivos.moveItem(at: pasta, to: emExclusao)
        }
        for nome in try nomesDasChaves() { try chaves.apagar(nome) }
        try chaves.apagar(nomeDoFuso)
        if arquivos.fileExists(atPath: emExclusao.path) { try arquivos.removeItem(at: emExclusao) }
    }

    private func nomesDasChaves() throws -> [String] {
        try chaves.nomes().filter { idDaChave($0) != nil }
    }

    private func idDaChave(_ nome: String) -> UUID? {
        let prefixo = titular + "."
        guard nome.hasPrefix(prefixo) else { return nil }
        return UUID(uuidString: String(nome.dropFirst(prefixo.count)))
    }

    private func excluirDoBackup(_ arquivo: inout URL) throws {
        var atributos = URLResourceValues()
        atributos.isExcludedFromBackup = true
        try arquivo.setResourceValues(atributos)
    }
}
