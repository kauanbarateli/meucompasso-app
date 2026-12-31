import Acesso
import AppKit
import DadosLocais
import Foundation
import os
import Security
import ShellKit

@MainActor
public protocol CopiaNaCasca: AnyObject {
    func contaMudou(de anterior: String?, para nova: String?)
    /// Quantas mudanças da conta ainda não subiram. Nulo quando não dá para saber.
    func pendencias(de titular: String) -> Int?
    /// Apaga deste Mac a cópia, as chaves e a fila da conta.
    func apagar(de titular: String) async throws
    func situacao(tela: Int) -> RespostaDoServico
    func responder(_ pedido: PedidoDaCopiaNaPonte, tela: Int) async -> RespostaDoServico
    /// A relação dos alertas previstos, guardada cifrada com a cópia da conta.
    func guardarPrevistos(_ dados: Data, de titular: String)
    func previstos(de titular: String) -> Data?
    func apagarPrevistos(de titular: String)
    /// Nulo quando a cópia não se lê.
    func tarefasNoMac(de titular: String) -> TarefasNoMac?
    /// Passados os 30 dias sem o serviço responder.
    func trancadaPorPrazo(de titular: String) -> Bool
    func vencimentoDoContato(de titular: String) -> Date?
    func horaDaCopia(de titular: String) -> Date?
    /// Logo depois de a pessoa clicar em "Continuar": abre a chave da cópia na mesma ação.
    func destrancarAoContinuar() async
}

/// Sem cópia em disco, não há relação guardada nem o que conferir.
extension CopiaNaCasca {
    public func guardarPrevistos(_ dados: Data, de titular: String) {}
    public func previstos(de titular: String) -> Data? { nil }
    public func apagarPrevistos(de titular: String) {}
    public func tarefasNoMac(de titular: String) -> TarefasNoMac? { nil }
    public func trancadaPorPrazo(de titular: String) -> Bool { false }
    public func vencimentoDoContato(de titular: String) -> Date? { nil }
    public func horaDaCopia(de titular: String) -> Date? { nil }
    public func destrancarAoContinuar() async {}
}

/// Coordena uma cópia por conta da janela. A rede continua sendo o primeiro lugar que dá os dados.
@MainActor
final class CopiaNoMac: CopiaNaCasca, Servico {
    private enum EstadoDaChave {
        case normal, ausente, bloqueada(String)
    }

    private final class ChavesAbertas {
        var valores: [String: Data] = [:]
    }

    private final class Sessao {
        let copia: CopiaPorTitular
        let chavesAbertas: ChavesAbertas
        private let agora: () -> Date
        var tela: Int?
        var consulta: Task<Void, Never>?
        var leitura: Task<LeituraDoPainel, Error>?
        var fotografia: LeituraDoPainel?
        var tentouEm: ContinuousClock.Instant?
        var ultimaHora: String?
        var pendencias: Int?
        var chave = EstadoDaChave.normal
        var abrindoChave = false
        /// A pessoa respondeu "Negar" ao pedido do macOS. O aviso continua, com o botão.
        var recusouChave = false
        var prepararOutra = false
        var perdeuCopia = false
        var semEspaco = false
        var offline = false
        var usaMotor = false
        private(set) var recusa: RecusaDaCopia?
        /// A trava é do prazo sem contato, e não de um acesso recusado: entrar de novo não é a saída.
        private(set) var semContato = false
        var coberta: Bool { recusa != nil }
        var ultimoPedido = 0
        var ultimoPedidoConfirmado = 0
        var pedidosAntesDaRecusa = 0

        func registrarPedido() -> Int {
            ultimoPedido += 1
            return ultimoPedido
        }

        func cobrir(_ codigo: RecusaDaCopia, do pedido: Int, semContato: Bool = false) {
            guard pedido > ultimoPedidoConfirmado else { return }
            recusa = codigo
            self.semContato = semContato
            pedidosAntesDaRecusa = ultimoPedido
            offline = false
            fotografia = nil
            do { try copia.guardarRecusaDoServico(codigo) }
            catch { Logger(subsystem: Identidade.identificador, category: "copia").error("recusa não foi guardada") }
        }

        func recebeuDados(do pedido: Int) -> Bool {
            guard pedido > pedidosAntesDaRecusa else { return false }
            if recusa != nil {
                do { try copia.limparRecusaDoServico() }
                catch {
                    Logger(subsystem: Identidade.identificador, category: "copia").error("recusa não pôde ser retirada")
                    return false
                }
                (recusa, semContato) = (nil, false)
            }
            ultimoPedidoConfirmado = max(ultimoPedidoConfirmado, pedido)
            offline = false
            do { try copia.registrarContato(agora()) }
            catch { Logger(subsystem: Identidade.identificador, category: "copia").error("contato não foi anotado") }
            return true
        }
        var fuso: String

        init(
            copia: CopiaPorTitular, chavesAbertas: ChavesAbertas, tela: Int?, fuso: String,
            agora: @escaping () -> Date
        ) {
            self.agora = agora
            self.copia = copia
            self.chavesAbertas = chavesAbertas
            self.tela = tela
            self.fuso = fuso
            do { recusa = try copia.recusaDoServico() }
            catch { recusa = .semSessao }
            semContato = recusa == .semSessao && copia.prazoVenceu(agora())
        }
    }

    private struct Situacao: Encodable {
        let situacao: String
        var hora: String?
        var fuso: String?
        var pendencias: Int?
        var aviso: String?
    }

    private let cliente: ClienteDaAPI
    private let pasta: URL
    private let chaveiro: any Cofre
    private let nomesDasChaves: () throws -> [String]
    private let agora: () -> Date
    private let oferecerOutraCopia: @MainActor (Int?) async -> Bool
    private let relogio = ContinuousClock()
    private let registro = Logger(subsystem: Identidade.identificador, category: "copia")
    private var ativa: Sessao?
    private var ultimaConta: (titular: String, tela: Int)?

    convenience init(cliente: ClienteDaAPI, pasta: URL, chaveiro: Chaveiro) {
        self.init(cliente: cliente, pasta: pasta, chaveiro: chaveiro, nomes: chaveiro.nomes)
    }

    init(
        cliente: ClienteDaAPI, pasta: URL, chaveiro: any Cofre, nomes: @escaping () throws -> [String],
        agora: @escaping () -> Date = Date.init,
        oferecerOutraCopia: @escaping @MainActor (Int?) async -> Bool = {
            await ConfirmacaoDaCopia.outraCopia(pendencias: $0, na: NSApplication.shared.keyWindow)
        }
    ) {
        self.agora = agora
        self.oferecerOutraCopia = oferecerOutraCopia
        self.cliente = cliente
        self.pasta = pasta
        self.chaveiro = chaveiro
        self.nomesDasChaves = nomes
    }

    func contaMudou(de anterior: String?, para nova: String?) {
        ativa?.consulta?.cancel()
        ativa?.leitura?.cancel()
        ativa?.chavesAbertas.valores.removeAll()
        ativa = nil
        guard let nova else { return }
        let abertas = ChavesAbertas()
        guard let copia = try? copiaDe(nova, abertas: abertas) else { return }
        let tela = ultimaConta?.titular == nova ? ultimaConta?.tela : nil
        let dado = try? chaveiro.ler(copia.nomeDoFuso)
        let fuso = dado.flatMap { String(data: $0, encoding: .utf8) } ?? TimeZone.current.identifier
        let sessao = Sessao(copia: copia, chavesAbertas: abertas, tela: tela, fuso: fuso, agora: agora)
        ativa = sessao
        atualizar(sessao, agora: true)
    }

    private func copiaDe(_ titular: String, abertas: ChavesAbertas) throws -> CopiaPorTitular {
        let chaveiro = self.chaveiro
        let chaves = ChavesDaCopia(
            ler: { nome in
                if let guardada = abertas.valores[nome] { return guardada }
                do { return try chaveiro.ler(nome) }
                catch let falha as FalhaDoChaveiro
                    where [errSecInteractionNotAllowed, errSecAuthFailed].contains(falha.status) {
                    throw FalhaAoLerChaveDaCopia.acessoRecusado
                }
            },
            abrir: chaveiro.lerPerguntando, guardar: chaveiro.guardar, apagar: chaveiro.apagar, nomes: nomesDasChaves)
        return try CopiaPorTitular(pasta: pasta, titular: titular, chaves: chaves)
    }

    func pendencias(de titular: String) -> Int? {
        (try? copiaDe(titular, abertas: ChavesAbertas()))?.pendenciasGuardadas()
    }

    /// A cópia da sessão já abriu as chaves; a de outra conta é montada só para a operação.
    private func copiaDosAlertas(_ titular: String) -> CopiaPorTitular? {
        if let ativa, ativa.copia.titular == titular { return ativa.copia }
        return try? copiaDe(titular, abertas: ChavesAbertas())
    }

    func guardarPrevistos(_ dados: Data, de titular: String) {
        do { try copiaDosAlertas(titular)?.guardarPrevistos(dados) }
        catch { registro.error("alertas previstos não foram guardados") }
    }

    func previstos(de titular: String) -> Data? { copiaDosAlertas(titular)?.previstos() }

    func apagarPrevistos(de titular: String) { copiaDosAlertas(titular)?.apagarPrevistos() }

    func tarefasNoMac(de titular: String) -> TarefasNoMac? {
        guard let geracao = try? copiaDosAlertas(titular)?.abrir() else { return nil }
        return try? ArmazemDoMotor(geracao: geracao, criar: false).tarefasNoMac()
    }

    func trancadaPorPrazo(de titular: String) -> Bool {
        copiaDosAlertas(titular)?.prazoVenceu(agora()) ?? false
    }

    func vencimentoDoContato(de titular: String) -> Date? {
        copiaDosAlertas(titular)?.vencimentoDoContato(agora())
    }

    func horaDaCopia(de titular: String) -> Date? {
        guard let sessao = ativa, sessao.copia.titular == titular, let hora = sessao.ultimaHora else { return nil }
        let formato = ISO8601DateFormatter()
        formato.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let data = formato.date(from: hora) { return data }
        formato.formatOptions = [.withInternetDateTime]
        return formato.date(from: hora)
    }

    func apagar(de titular: String) async throws {
        // Primeiro param a carga e a leitura da conta: nada grava depois de apagado.
        if ativa?.copia.titular == titular { contaMudou(de: titular, para: nil) }
        if ultimaConta?.titular == titular { ultimaConta = nil }
        try copiaDe(titular, abertas: ChavesAbertas()).excluirConfirmada()
        await cliente.esquecer()
    }

    func conta(tela: Int) async -> RespostaDoServico {
        let resposta = await cliente.conta(tela: tela)
        if case .conta(let titular) = resposta.resultado {
            if tela >= (ultimaConta?.tela ?? tela) { ultimaConta = (titular, tela) }
            if let ativa, ativa.copia.titular == titular, ativa.tela == nil || tela >= (ativa.tela ?? tela) {
                ativa.tela = tela
                atualizar(ativa)
            }
        }
        return resposta
    }

    func diagnosticar(_ aviso: AvisoDeDiagnostico, tela: Int) async {
        await cliente.diagnosticar(aviso, tela: tela)
    }

    func consultar(_ nome: String, parametros: [String: String], tela: Int) async -> RespostaDoServico {
        let sessao = ativa
        let pedido = sessao?.registrarPedido()
        let resposta = await cliente.consultar(nome, parametros: parametros, tela: tela)
        return await receber(resposta, de: nome, na: sessao, pedido: pedido, tela: tela)
    }

    /// Num lote, cada resposta vale para a cópia o que valeria sozinha.
    func consultarEmLote(_ consultas: [ConsultaDaPonte], tela: Int) async -> [RespostaDoServico] {
        let sessao = ativa
        let pedido = sessao?.registrarPedido()
        let respostas = await cliente.consultarEmLote(consultas, tela: tela)
        // Todas são do mesmo pedido, e a recusa que chega depois de um dado dele se perderia: as
        // recusas entram primeiro.
        let lidas = Array(zip(consultas, respostas))
        func recusada(_ indice: Int) -> Bool {
            guard case .falha(let codigo, _) = lidas[indice].1.resultado else { return false }
            return RecusaDaCopia(rawValue: codigo) != nil
        }
        var recebidas = respostas
        for indice in lidas.indices.filter(recusada) + lidas.indices.filter({ !recusada($0) }) {
            let (uma, resposta) = lidas[indice]
            recebidas[indice] = await receber(resposta, de: uma.nome, na: sessao, pedido: pedido, tela: tela)
        }
        return recebidas
    }

    private func receber(
        _ resposta: RespostaDoServico, de nome: String, na sessao: Sessao?, pedido: Int?, tela: Int
    ) async -> RespostaDoServico {
        if let sessao, let pedido, ativa === sessao, tela == sessao.tela {
            switch resposta.resultado {
            case .dados(let dados):
                let voltou = sessao.offline
                if sessao.recebeuDados(do: pedido) {
                    if nome == "tarefasDeHoje" || nome == "minhaConta" { guardarFuso(dados, sessao) }
                    if nome == "capaDoPainel" { reconciliarCapa(dados, na: sessao) }
                    if nome == "escolhasDeModulos" { guardarAreas(dados, na: sessao) }
                    atualizar(sessao, agora: voltou)
                } else if let recusa = sessao.recusa {
                    return Self.responderRecusa(recusa, de: sessao)
                }
            case .falha("sem_internet", _):
                cobrirSeVencida(sessao)
                sessao.offline = !sessao.coberta
            default:
                await cobrirSeRecusada(resposta.resultado, na: sessao, tela: tela, pedido: pedido)
                if case .falha("sem_resposta", _) = resposta.resultado { cobrirSeVencida(sessao) }
            }
            return Self.manterRecusaNaQueda(resposta, de: sessao)
        }
        return resposta
    }

    /// A capa não tem cópia neste Mac: vem do serviço, e sem ele fica a ilustrada.
    func capa(_ numero: Int, tela: Int) async -> CapaDoServico {
        if let ativa, ativa.tela == tela, ativa.recusa != nil { return .semImagem(status: 401) }
        return await cliente.capa(numero, tela: tela)
    }

    func privada(_ nome: String, entrada: Data, tela: Int) async -> RespostaDoServico {
        await soComRede(tela: tela) { await $0.privada(nome, entrada: entrada, tela: tela) }
    }

    /// A chave só passa: não vai para a cópia nem para a fila (ADR 0145).
    func conectarPorChave(_ chave: PedidoComChave, tela: Int) async -> RespostaDoServico {
        await soComRede(tela: tela) { await $0.conectarPorChave(chave, tela: tela) }
    }

    /// O que só acontece no serviço: sem rede é recusado na hora, sem guardar nada.
    private func soComRede(
        tela: Int, _ pedir: @Sendable (ClienteDaAPI) async -> RespostaDoServico
    ) async -> RespostaDoServico {
        let sessao = ativa
        if let sessao, sessao.tela == tela {
            if let recusa = sessao.recusa { return Self.responderRecusa(recusa, de: sessao) }
            if sessao.offline { return Self.falha("sem_internet", "Essa ação precisa de internet.") }
        }
        let pedido = sessao?.registrarPedido()
        let resposta = await pedir(cliente)
        if let sessao, let pedido, ativa === sessao, sessao.tela == tela {
            switch resposta.resultado {
            case .dados:
                if !sessao.recebeuDados(do: pedido), let recusa = sessao.recusa {
                    return Self.responderRecusa(recusa, de: sessao)
                }
            case .falha("sem_internet", _):
                sessao.offline = !sessao.coberta
            default:
                await cobrirSeRecusada(resposta.resultado, na: sessao, tela: tela, pedido: pedido)
            }
            return Self.manterRecusaNaQueda(resposta, de: sessao)
        }
        return resposta
    }

    func enviar(_ operacao: Data, tela: Int) async -> RespostaDoServico {
        let sessao = ativa
        if let sessao, sessao.tela == tela {
            if sessao.offline { cobrirSeVencida(sessao) }
            if let recusa = sessao.recusa { return Self.responderRecusa(recusa, de: sessao) }
            if sessao.offline {
                atualizar(sessao)
                return Self.falha("sem_internet", "Essa ação precisa de internet.")
            }
        }
        let pedido = sessao?.registrarPedido()
        // A conta da cópia é a dona da fila: com o acesso de outra, o pedido não sai.
        let daFila = sessao?.tela == tela ? sessao?.copia.titular : nil
        let resposta = await cliente.enviar(operacao, tela: tela, daFila: daFila)
        if let sessao, let pedido, ativa === sessao, sessao.tela == tela {
            switch resposta.resultado {
            case .recibo:
                if sessao.recebeuDados(do: pedido) { atualizar(sessao, agora: true) }
                else if let recusa = sessao.recusa { return Self.responderRecusa(recusa, de: sessao) }
            case .falha("sem_internet", _):
                cobrirSeVencida(sessao)
                sessao.offline = !sessao.coberta
                if let recusa = sessao.recusa { return Self.responderRecusa(recusa, de: sessao) }
                return Self.falha("sem_internet", "Essa ação precisa de internet.")
            default:
                await cobrirSeRecusada(resposta.resultado, na: sessao, tela: tela, pedido: pedido)
            }
            return Self.manterRecusaNaQueda(resposta, de: sessao)
        }
        return resposta
    }

    /// Passado o prazo sem o serviço responder, a leitura trava e pede internet. Nada é apagado, e
    /// a primeira resposta do serviço libera.
    private func cobrirSeVencida(_ sessao: Sessao) {
        guard !sessao.coberta, sessao.copia.prazoVenceu(agora()) else { return }
        sessao.cobrir(.semSessao, do: sessao.registrarPedido(), semContato: true)
    }

    /// Antes de mostrar o que está no Mac: vencido o prazo, o serviço é perguntado uma vez. O que
    /// o app sabe da conta sem rede não vale como contato.
    private func conferirPrazo(_ sessao: Sessao, tela: Int) async {
        guard !sessao.coberta, sessao.copia.prazoVenceu(agora()) else { return }
        let pedido = sessao.registrarPedido()
        let resposta = await cliente.consultar("minhaConta", parametros: [:], tela: tela)
        guard ativa === sessao, sessao.tela == tela else { return }
        if case .dados = resposta.resultado {
            _ = sessao.recebeuDados(do: pedido)
            return
        }
        await cobrirSeRecusada(resposta.resultado, na: sessao, tela: tela, pedido: pedido)
        if !sessao.coberta { sessao.cobrir(.semSessao, do: pedido, semContato: true) }
    }

    private func cobrirSeRecusada(
        _ resultado: ResultadoDoServico, na sessao: Sessao, tela: Int, pedido: Int
    ) async {
        guard case .falha(let codigo, _) = resultado, let recusa = RecusaDaCopia(rawValue: codigo)
        else { return }
        sessao.cobrir(recusa, do: pedido)
        if recusa == .contaExcluida, sessao.recusa == recusa, await corresponde(sessao, tela: tela) {
            do { try sessao.copia.excluirConfirmada() }
            catch { registro.error("exclusão da cópia falhou") }
        }
    }

    func situacao(tela: Int) -> RespostaDoServico {
        guard let sessao = ativa, sessao.tela == tela else {
            return Self.dados(Situacao(situacao: "ao_vivo"))
        }
        if sessao.offline { cobrirSeVencida(sessao) }
        if let recusa = sessao.recusa { return Self.responderRecusa(recusa, de: sessao) }
        // Com ou sem internet: só a pessoa resolve a chave, e ela precisa saber.
        if !sessao.prepararOutra, let chave = Self.situacaoDaChave(sessao) { return chave }
        guard sessao.offline else { return Self.dados(Situacao(situacao: "ao_vivo")) }
        atualizar(sessao)
        if let hora = sessao.ultimaHora {
            return Self.dados(Situacao(situacao: "dados_de", hora: hora, fuso: sessao.fuso))
        }
        if sessao.semEspaco { return Self.dados(Situacao(situacao: "sem_espaco")) }
        if sessao.prepararOutra { return Self.dados(Situacao(situacao: "carregando", aviso: "nova_copia")) }
        let aviso = sessao.perdeuCopia ? "copia_perdida" : nil
        return Self.dados(Situacao(situacao: "carregando", aviso: aviso))
    }

    private static func situacaoDaChave(_ sessao: Sessao) -> RespostaDoServico? {
        var valor: [String: Any] = ["pendencias": sessao.pendencias.map { $0 as Any } ?? NSNull()]
        switch sessao.chave {
        case .normal: return nil
        case .bloqueada: valor["situacao"] = "chave_bloqueada"
        case .ausente: valor["situacao"] = "precisa_decisao"
        }
        if sessao.recusouChave { valor["recusada"] = true }
        guard let dados = try? JSONSerialization.data(withJSONObject: valor) else { return nil }
        return RespostaDoServico(.dados(dados))
    }

    private struct CapaDaConta: Decodable {
        struct Capa: Decodable { let image_id: String?; let focus_x: Int; let focus_y: Int }
        let id: String
        let version: Int
        let cover: Capa
        /// A escolha e a foto guardada (ADR 0143). O serviço de antes não as manda.
        let choice: String?
        let photo: Capa?
    }

    /// Uma leitura confirmada descarta miniatura de imagem antiga e atualiza seu foco. A foto
    /// guardada na conta mantém a miniatura mesmo quando outra imagem aparece.
    private func reconciliarCapa(_ dados: Data, na sessao: Sessao) {
        guard let lida = try? JSONDecoder().decode(CapaDaConta.self, from: dados),
              lida.id == sessao.copia.titular,
              let geracao = try? sessao.copia.abrir(),
              let banco = try? geracao.abrirCopia() else { return }
        let foto = lida.choice == nil ? lida.cover : lida.photo
        try? CapaEmCopia(banco: banco).reconciliar(id: foto?.image_id.flatMap(UUID.init(uuidString:)),
            versao: lida.version, focoX: foto?.focus_x ?? 5000, focoY: foto?.focus_y ?? 5000)
    }

    /// O que o serviço acabou de dizer sobre as áreas vale também sem internet.
    private func guardarAreas(_ dados: Data, na sessao: Sessao) {
        guard let geracao = try? sessao.copia.abrir(), let banco = try? geracao.abrirCopia() else { return }
        try? AreasEmCopia(banco: banco).guardar(respostaDoServico: dados)
    }

    func responder(_ pedido: PedidoDaCopiaNaPonte, tela: Int) async -> RespostaDoServico {
        if case .situacao = pedido {
            guard let sessao = ativa, await corresponde(sessao, tela: tela) else {
                return Self.dados(Situacao(situacao: "ao_vivo"))
            }
            if sessao.offline { cobrirSeVencida(sessao) }
            if sessao.offline, !sessao.coberta, !sessao.usaMotor || sessao.ultimaHora == nil {
                do { _ = try await ler(sessao, id: nil) }
                catch { anotarFalhaLocal(error, na: sessao) }
                guard await corresponde(sessao, tela: tela) else {
                    return Self.dados(Situacao(situacao: "ao_vivo"))
                }
            }
            return situacao(tela: tela)
        }
        guard let sessao = ativa, await corresponde(sessao, tela: tela) else {
            return Self.falha("sem_sessao", "Entre de novo para continuar.")
        }
        switch pedido {
        case .situacao: return situacao(tela: tela)
        case .capaGuardarNativa:
            return Self.falha("invalido", "A miniatura precisa ser conferida pelo app.")
        case .capaGuardar(let id, let versao, let focoX, let focoY, let tipo, let bytes):
            let resposta = await consultar("capaDoPainel", parametros: [:], tela: tela)
            if case .falha = resposta.resultado { return resposta }
            if case .falhaDoPedido = resposta.resultado { return resposta }
            guard await corresponde(sessao, tela: tela), !sessao.coberta, sessao.recusa == nil,
                  case .dados(let dados) = resposta.resultado,
                  let lida = try? JSONDecoder().decode(CapaDaConta.self, from: dados),
                  lida.id == sessao.copia.titular, lida.version == versao,
                  lida.cover.image_id == id.uuidString.lowercased(),
                  lida.cover.focus_x == focoX, lida.cover.focus_y == focoY else {
                return Self.falha("sem_resposta", "Não foi possível conferir a imagem da conta.")
            }
            do {
                guard let geracao = try sessao.copia.abrir() else {
                    return Self.falha("sem_resposta", "A cópia deste Mac ainda não está disponível.")
                }
                let registro = CapaEmCopia.Registro(id: id, versao: versao, focoX: focoX, focoY: focoY,
                                                  tipo: tipo, miniatura: bytes)
                try CapaEmCopia(banco: geracao.abrirCopia()).guardar(registro)
                return RespostaDoServico(.dados(Data("null".utf8)))
            } catch {
                anotarFalhaLocal(error, na: sessao)
                return Self.falha("sem_resposta", "Não foi possível guardar a miniatura.")
            }
        case .capaLer:
            await conferirPrazo(sessao, tela: tela)
            guard await corresponde(sessao, tela: tela) else {
                return Self.falha("sem_sessao", "Entre de novo para continuar.")
            }
            if let recusa = sessao.recusa { return Self.responderRecusa(recusa, de: sessao) }
            guard !sessao.coberta else { return Self.falha("sem_sessao", "Entre de novo para continuar.") }
            do {
                guard let geracao = try sessao.copia.abrir(),
                      let registro = try CapaEmCopia(banco: geracao.abrirCopia()).ler() else {
                    return RespostaDoServico(.dados(Data("null".utf8)))
                }
                let miniatura = try miniaturaParaAPagina(registro.miniatura)
                let valor: [String: Any] = [
                    "account": sessao.copia.titular,
                    "image_id": registro.id.uuidString.lowercased(), "version": registro.versao,
                    "focus_x": registro.focoX, "focus_y": registro.focoY,
                    "type": tipoDaMiniatura(miniatura), "bytes": miniatura.base64EncodedString(),
                ]
                return RespostaDoServico(.dados(try JSONSerialization.data(withJSONObject: valor)))
            } catch {
                anotarFalhaLocal(error, na: sessao)
                return Self.falha("sem_resposta", "A cópia deste Mac ainda não está disponível.")
            }
        case .areasLer:
            await conferirPrazo(sessao, tela: tela)
            guard await corresponde(sessao, tela: tela) else {
                return Self.falha("sem_sessao", "Entre de novo para continuar.")
            }
            if let recusa = sessao.recusa { return Self.responderRecusa(recusa, de: sessao) }
            guard !sessao.coberta else { return Self.falha("sem_sessao", "Entre de novo para continuar.") }
            do {
                let desativadas = try sessao.copia.abrir().map {
                    try AreasEmCopia(banco: $0.abrirCopia()).ler()
                } ?? []
                return RespostaDoServico(.dados(
                    try JSONSerialization.data(withJSONObject: ["desativadas": desativadas])))
            } catch {
                anotarFalhaLocal(error, na: sessao)
                return Self.falha("sem_resposta", "A cópia deste Mac ainda não está disponível.")
            }
        case .menuLer, .menuGuardar:
            await conferirPrazo(sessao, tela: tela)
            guard await corresponde(sessao, tela: tela) else {
                return Self.falha("sem_sessao", "Entre de novo para continuar.")
            }
            if let recusa = sessao.recusa { return Self.responderRecusa(recusa, de: sessao) }
            guard !sessao.coberta else { return Self.falha("sem_sessao", "Entre de novo para continuar.") }
            do {
                let menu = try sessao.copia.abrir().map { MenuEmCopia(banco: try $0.abrirCopia()) }
                guard case .menuGuardar(let preferencia) = pedido else {
                    return RespostaDoServico(.dados(try menu?.ler() ?? Data("null".utf8)))
                }
                guard let menu else {
                    return Self.falha("sem_resposta", "A cópia deste Mac ainda não está disponível.")
                }
                try menu.guardar(preferencia)
                return RespostaDoServico(.dados(Data("null".utf8)))
            } catch {
                anotarFalhaLocal(error, na: sessao)
                return Self.falha("sem_resposta", "A cópia deste Mac ainda não está disponível.")
            }
        case .motor(let pedido):
            return await atenderMotor(pedido, na: sessao, tela: tela)
        case .recuperar:
            if let recusa = sessao.recusa { return Self.responderRecusa(recusa, de: sessao) }
            guard !sessao.coberta else { return situacao(tela: tela) }
            switch sessao.chave {
            case .bloqueada(let nome):
                await destrancar(nome, na: sessao, tela: tela)
            case .ausente:
                sessao.prepararOutra = true
                atualizar(sessao, agora: true)
            case .normal: break
            }
            return situacao(tela: tela)
        case .ler(let id, let pagina):
            await conferirPrazo(sessao, tela: tela)
            if let recusa = sessao.recusa { return Self.responderRecusa(recusa, de: sessao) }
            guard sessao.offline, !sessao.coberta else {
                return Self.falha("sem_resposta", "Atualize a leitura para continuar.")
            }
            do {
                let fotografia = try await ler(sessao, id: id)
                guard await corresponde(sessao, tela: tela), sessao.offline, !sessao.coberta else {
                    return Self.falha("sem_sessao", "Entre de novo para continuar.")
                }
                return RespostaDoServico(.dados(try fotografia.pagina(pagina)))
            } catch FalhaDaLeituraDoPainel.appDesatualizado {
                return Self.falha("app_desatualizado", "Atualize o app para continuar.")
            } catch {
                anotarFalhaLocal(error, na: sessao)
                return Self.falha("sem_internet", "A cópia deste Mac ainda não está disponível.")
            }
        }
    }

    private func atenderMotor(_ pedido: PedidoDoMotorNaPonte, na sessao: Sessao, tela: Int) async -> RespostaDoServico {
        if case .receber(let id, let cursor) = pedido {
            let pedido = sessao.registrarPedido()
            let consulta = PedidoDeCopia(cursor: cursor, titular: sessao.copia.titular, requestId: id)
            let resposta = await cliente.receberParaMotor(consulta, tela: tela)
            guard ativa === sessao, sessao.tela == tela else {
                return Self.falha("sem_sessao", "Entre de novo para continuar.")
            }
            switch resposta.resultado {
            case .dados:
                if !sessao.recebeuDados(do: pedido), let recusa = sessao.recusa {
                    return Self.responderRecusa(recusa, de: sessao)
                }
            case .falha("sem_internet", _):
                cobrirSeVencida(sessao)
                sessao.offline = !sessao.coberta
            default: await cobrirSeRecusada(resposta.resultado, na: sessao, tela: tela, pedido: pedido)
            }
            return Self.manterRecusaNaQueda(resposta, de: sessao)
        }

        await conferirPrazo(sessao, tela: tela)
        guard ativa === sessao, sessao.tela == tela else {
            return Self.falha("sem_sessao", "Entre de novo para continuar.")
        }
        if let recusa = sessao.recusa { return Self.responderRecusa(recusa, de: sessao) }
        do {
            let geracao: GeracaoDaCopia
            if let ativa = try sessao.copia.abrir() { geracao = ativa }
            else { geracao = try sessao.copia.preparar() }
            let armazem = try ArmazemDoMotor(geracao: geracao)
            let resposta: Data
            switch pedido {
            case .ler(let depois, let revisao):
                resposta = try armazem.ler(geracao: geracao, depois: depois, revisao: revisao, fuso: sessao.fuso)
            case .gravar(let revisao, let mudancas):
                resposta = try armazem.aplicar(mudancas, revisao: revisao)
            case .receber: return Self.falha("invalido", "O pedido da cópia não vale.")
            }
            if let hora = try? armazem.horaDaLeitura() {
                sessao.ultimaHora = hora
                try? sessao.copia.publicarMotor(geracao, horaConferida: hora)
            }
            if !sessao.prepararOutra { (sessao.chave, sessao.recusouChave) = (.normal, false) }
            if !sessao.usaMotor {
                sessao.usaMotor = true
                sessao.consulta?.cancel()
            }
            return RespostaDoServico(.dados(resposta))
        } catch FalhaDoArmazemDoMotor.revisaoAntiga {
            return Self.falha("copia_mudou", "Os dados mudaram. Confira antes de fazer outra alteração.")
        } catch {
            sessao.ultimaHora = nil
            anotarFalhaLocal(error, na: sessao)
            switch error {
            case FalhaDaCopia.chaveRecusada, FalhaDaCopia.chaveAusente, FalhaDaCopia.chaveInvalida:
                return Self.trancada(pendencias: sessao.copia.pendenciasGuardadas())
            default:
                return Self.falha("falha_local", "Não foi possível guardar a alteração neste Mac.")
            }
        }
    }

    /// A página separa os dois casos: sem nada na fila, o que é novo pode ir direto ao serviço; com
    /// algo por sair, ou sem como contar, não passa na frente.
    private static func trancada(pendencias: Int?) -> RespostaDoServico {
        pendencias == 0
            ? falha("copia_trancada", "A cópia deste Mac está trancada.")
            : falha("copia_trancada_com_fila", "A cópia deste Mac está trancada e há alterações esperando para sair.")
    }

    func destrancarAoContinuar() async {
        guard let sessao = ativa, !sessao.coberta else { return }
        do { _ = try sessao.copia.abrir() }
        catch {
            anotarFalhaLocal(error, na: sessao)
            if case .bloqueada(let nome) = sessao.chave { await destrancar(nome, na: sessao, tela: nil) }
        }
    }

    /// Sem `tela`, é o "Continuar": a página ainda não perguntou de quem é a conta.
    private func destrancar(_ nome: String, na sessao: Sessao, tela: Int?) async {
        guard !sessao.abrindoChave else { return }
        sessao.abrindoChave = true
        defer { sessao.abrindoChave = false }
        let chaveiro = self.chaveiro
        let lida: Result<Data?, any Error> = await Task.detached(priority: .userInitiated) {
            Result { try chaveiro.lerPerguntando(nome) }
        }.value
        if let tela {
            guard await corresponde(sessao, tela: tela) else { return }
        } else {
            guard ativa === sessao else { return }
        }
        switch lida {
        case .failure:
            let jaTinhaRecusado = sessao.recusouChave
            sessao.recusouChave = true
            // Na segunda recusa há uma saída: preparar outra cópia, se a pessoa confirmar.
            guard jaTinhaRecusado, await oferecerOutraCopia(sessao.pendencias),
                  ativa === sessao, !sessao.coberta else { return }
            sessao.prepararOutra = true
        case .success(let dados):
            guard let dados, dados.count == 32 else {
                (sessao.chave, sessao.pendencias) = (.ausente, sessao.copia.pendenciasGuardadas())
                return
            }
            // O macOS pode liberar só esta leitura. A chave em memória vale só nesta sessão.
            sessao.chavesAbertas.valores[nome] = dados
            (sessao.chave, sessao.recusouChave) = (.normal, false)
        }
        atualizar(sessao, agora: true)
    }

    private func anotarFalhaLocal(_ erro: Error, na sessao: Sessao) {
        guard ativa === sessao else { return }
        let falha = erro as NSError
        if (erro as? FalhaDoBancoLocal)?.semEspaco == true
            || (erro as? CocoaError)?.code == .fileWriteOutOfSpace
            || (erro as? POSIXError)?.code == .ENOSPC
            || (falha.userInfo[NSUnderlyingErrorKey] as? POSIXError)?.code == .ENOSPC {
            sessao.semEspaco = true
            return
        }
        if sessao.prepararOutra { return }
        switch erro {
        case FalhaDaCopia.chaveAusente(let pendencias):
            (sessao.chave, sessao.pendencias) = (.ausente, pendencias)
        case FalhaDaCopia.chaveInvalida:
            (sessao.chave, sessao.pendencias) = (.ausente, sessao.copia.pendenciasGuardadas())
        case FalhaDaCopia.chaveRecusada(let nome, let pendencias):
            (sessao.chave, sessao.pendencias) = (.bloqueada(nome), pendencias)
        default: break
        }
    }

    private func corresponde(_ sessao: Sessao, tela: Int) async -> Bool {
        let titular = await cliente.contaDaJanela(tela)
        return ativa === sessao && sessao.tela == tela && titular == sessao.copia.titular
    }

    private func ler(_ sessao: Sessao, id: UUID?) async throws -> LeituraDoPainel {
        if let id {
            guard let fotografia = sessao.fotografia, fotografia.id == id else { throw FalhaDaLeituraDoPainel.paginaInvalida }
            return fotografia
        }
        if try sessao.copia.perdeuCopiaPublicada() {
            sessao.perdeuCopia = true
            sessao.ultimaHora = nil
            sessao.fotografia = nil
            atualizar(sessao)
            throw FalhaDaLeituraDoPainel.incompleta
        }
        if let fotografia = sessao.fotografia { return fotografia }
        if let leitura = sessao.leitura { return try await leitura.value }
        guard let geracao = try sessao.copia.abrir() else { throw FalhaDaLeituraDoPainel.incompleta }
        let fuso = sessao.fuso
        let inicio = relogio.now
        let leitura = Task.detached(priority: .userInitiated) { try LeituraDoPainel(geracao: geracao, fuso: fuso) }
        sessao.leitura = leitura
        defer { sessao.leitura = nil }
        let fotografia = try await leitura.value
        guard ativa === sessao else { throw CancellationError() }
        sessao.fotografia = fotografia
        sessao.ultimaHora = fotografia.hora
        registro.info("leitura local pronta contagem=\(fotografia.contagem) duração=\(String(describing: inicio.duration(to: self.relogio.now)), privacy: .public)")
        return fotografia
    }

    private func atualizar(_ sessao: Sessao, agora: Bool = false) {
        guard sessao.consulta == nil, let tela = sessao.tela, !sessao.usaMotor || sessao.prepararOutra
        else { return }
        let recuperando = sessao.prepararOutra
        if !recuperando {
            guard case .normal = sessao.chave else { return }
        }
        if !agora, let tentou = sessao.tentouEm, tentou.duration(to: relogio.now) < .seconds(30) { return }
        sessao.tentouEm = relogio.now
        let cliente = self.cliente
        sessao.consulta = Task { [weak self, weak sessao] in
            guard let self, let sessao else { return }
            defer { sessao.consulta = nil }
            let inicio = self.relogio.now
            let preparo = PreparoDaCopia(copia: sessao.copia) { consulta in
                let pedido = sessao.registrarPedido()
                let recebimento = await cliente.receberCopia(consulta, tela: tela)
                guard !Task.isCancelled, self.ativa === sessao, sessao.tela == tela else {
                    return RecebimentoDaConta(titular: nil, resposta: .falha(codigo: "sem_resposta"))
                }
                switch recebimento.resposta {
                case .pagina, .cursorVencido:
                    if recebimento.titular == sessao.copia.titular,
                       !sessao.recebeuDados(do: pedido), let recusa = sessao.recusa {
                        return RecebimentoDaConta(titular: recebimento.titular, resposta: .falha(codigo: recusa.rawValue))
                    }
                case .falha(let codigo):
                    if let recusa = RecusaDaCopia(rawValue: codigo),
                       recebimento.titular == sessao.copia.titular
                        || (recebimento.titular == nil && [RecusaDaCopia.semSessao, .appDesatualizado].contains(recusa)) {
                        sessao.cobrir(recusa, do: pedido)
                    }
                }
                return recebimento
            }
            do {
                if try sessao.copia.perdeuCopiaPublicada() {
                    sessao.perdeuCopia = true
                    sessao.ultimaHora = nil
                    sessao.fotografia = nil
                }
                var esperas = [Duration.milliseconds(250), .milliseconds(500), .seconds(1)].makeIterator()
                var resultado = try await preparo.sincronizar(recuperando: recuperando)
                while resultado == .interrompida(codigo: "limite_da_carga"), let espera = esperas.next() {
                    try await Task.sleep(for: espera)
                    guard self.ativa === sessao else { return }
                    resultado = try await preparo.sincronizar(recuperando: recuperando)
                }
                guard self.ativa === sessao else { return }
                switch resultado {
                case .pronta:
                    sessao.fotografia = nil
                    sessao.perdeuCopia = false
                    sessao.semEspaco = false
                    sessao.chave = .normal
                    sessao.prepararOutra = false
                    self.registrarCarga("pronta", desde: inicio)
                case .interrompida(let codigo):
                    self.registrarCarga(codigo, desde: inicio)
                }
            } catch is CancellationError {
                self.registrarCarga("cancelada", desde: inicio)
            } catch {
                self.anotarFalhaLocal(error, na: sessao)
                self.registrarCarga(sessao.semEspaco ? "sem_espaco" : "falha_local", desde: inicio)
            }
        }
    }

    private func guardarFuso(_ dados: Data, _ sessao: Sessao) {
        guard let valor = try? JSONSerialization.jsonObject(with: dados) as? [String: Any],
            let fuso = valor["fuso"] as? String, TimeZone(identifier: fuso) != nil, sessao.fuso != fuso
        else { return }
        sessao.fuso = fuso
        sessao.fotografia = nil
        do { try chaveiro.guardar(Data(fuso.utf8), em: sessao.copia.nomeDoFuso) }
        catch { registro.error("fuso da cópia não foi guardado") }
    }

    private func registrarCarga(_ codigo: String, desde inicio: ContinuousClock.Instant) {
        registro.info("carga código=\(codigo, privacy: .public) duração=\(String(describing: inicio.duration(to: self.relogio.now)), privacy: .public)")
    }

    private static func dados(_ valor: some Encodable) -> RespostaDoServico {
        if let dados = try? JSONEncoder().encode(valor) { return RespostaDoServico(.dados(dados)) }
        return falha("sem_resposta", "Não foi possível abrir a cópia.")
    }

    private static func manterRecusaNaQueda(_ resposta: RespostaDoServico, de sessao: Sessao) -> RespostaDoServico {
        guard let recusa = sessao.recusa, case .falha(let codigo, _) = resposta.resultado,
              ["sem_internet", "sem_resposta"].contains(codigo)
        else { return resposta }
        return responderRecusa(recusa, de: sessao)
    }

    private static func responderRecusa(_ recusa: RecusaDaCopia, de sessao: Sessao) -> RespostaDoServico {
        // Código próprio: a tela pede internet, e não uma entrada.
        if recusa == .semSessao, sessao.semContato {
            return falha("sem_contato", "Conecte à internet para continuar.")
        }
        let mensagem: String
        switch recusa {
        case .semSessao: mensagem = "Entre de novo para continuar."
        case .aceitePendente: mensagem = "Há um texto novo para aceitar."
        case .contaSuspensa: mensagem = "A conta está suspensa."
        case .contaExcluida: mensagem = "A conta foi excluída."
        case .appDesatualizado: mensagem = "Atualize o app para continuar."
        }
        return falha(recusa.rawValue, mensagem)
    }

    private static func falha(_ codigo: String, _ mensagem: String) -> RespostaDoServico {
        RespostaDoServico(.falha(codigo: codigo, mensagem: mensagem))
    }
}

/// Por que o pedido de sair não seguiu.
enum SemSaida: Equatable {
    case acessoTrancado, semConta, contaMudou, falhou
}

@MainActor
enum ConfirmacaoDaCopia {
    static func semSaida(_ motivo: SemSaida, na janela: NSWindow?) async {
        let alerta = NSAlert()
        alerta.messageText = "Não dá para sair agora"
        alerta.informativeText =
            switch motivo {
            case .acessoTrancado:
                "O macOS não entregou o acesso guardado deste Mac. Clique em Continuar na janela e, se ele pedir, digite a sua senha. Depois escolha Sair da conta… de novo. Nada foi apagado."
            case .semConta: "Não há conta conectada neste Mac."
            case .contaMudou:
                "A conta deste Mac mudou, e nada foi apagado. A janela passa a mostrar a conta atual: confira e escolha Sair da conta… de novo."
            case .falhou: "Não foi possível sair, e nada foi apagado. Tente de novo."
            }
        alerta.addButton(withTitle: "Entendi")
        guard let janela, janela.isVisible else {
            alerta.runModal()
            return
        }
        await alerta.beginSheetModal(for: janela)
    }

    static func aparelhoNaLista(na janela: NSWindow?) async {
        let alerta = NSAlert()
        alerta.messageText = "Você saiu neste Mac"
        alerta.informativeText = "O serviço não respondeu: este Mac continua na lista de aparelhos até ser encerrado em Ajustes."
        alerta.addButton(withTitle: "Entendi")
        guard let janela, janela.isVisible else {
            alerta.runModal()
            return
        }
        await alerta.beginSheetModal(for: janela)
    }

    static func saidaIncompleta(na janela: NSWindow?) async -> Bool {
        let alerta = NSAlert()
        alerta.messageText = "Não foi possível terminar de sair"
        alerta.informativeText = "Parte dos dados da conta ainda está neste Mac. Nada é aberto até terminar."
        alerta.addButton(withTitle: "Tentar de novo")
        alerta.addButton(withTitle: "Encerrar")
        guard let janela, janela.isVisible else { return alerta.runModal() == .alertFirstButtonReturn }
        return await alerta.beginSheetModal(for: janela) == .alertFirstButtonReturn
    }

    /// Depois de recusar duas vezes. Nada é apagado: a cópia antiga fica no disco.
    static func outraCopia(pendencias: Int?, na janela: NSWindow?) async -> Bool {
        let alerta = NSAlert()
        alerta.messageText = "Preparar outra cópia neste Mac?"
        let fila =
            switch pendencias {
            case 0: "Nada está esperando para ser enviado."
            case 1: "1 alteração ainda não foi enviada e fica de fora da cópia nova."
            case let quantas?: "\(quantas) alterações ainda não foram enviadas e ficam de fora da cópia nova."
            case nil: "Pode haver alterações ainda não enviadas, e elas ficam de fora da cópia nova."
            }
        alerta.informativeText = "O macOS não liberou a chave da cópia. A cópia nova vem da sua conta. \(fila)"
        alerta.addButton(withTitle: "Agora não")
        alerta.addButton(withTitle: "Preparar outra cópia")
        guard let janela, janela.isVisible else { return alerta.runModal() == .alertSecondButtonReturn }
        return await alerta.beginSheetModal(for: janela) == .alertSecondButtonReturn
    }

    static func sair(pendencias: Int?, na janela: NSWindow?) async -> Bool {
        let alerta = NSAlert()
        alerta.messageText = "Sair da conta neste Mac?"
        switch pendencias {
        case 0: alerta.informativeText = "A cópia deste Mac será apagada."
        case 1: alerta.informativeText = "1 mudança ainda não foi enviada. Descartar é definitivo."
        case let quantas?:
            alerta.informativeText = "\(quantas) mudanças ainda não foram enviadas. Descartar é definitivo."
        case nil:
            alerta.informativeText = "Não foi possível contar o que falta enviar. Descartar é definitivo."
        }
        alerta.addButton(withTitle: "Continuar na conta")
        alerta.addButton(withTitle: pendencias == 0 ? "Sair" : "Descartar e sair")
        guard let janela, janela.isVisible else { return alerta.runModal() == .alertSecondButtonReturn }
        let resultado = await alerta.beginSheetModal(for: janela)
        return resultado == .alertSecondButtonReturn
    }
}
