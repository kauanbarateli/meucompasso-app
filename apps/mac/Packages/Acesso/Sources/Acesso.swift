import Foundation
import ShellKit

/// Como este Mac se apresenta na lista de aparelhos.
public struct Aparelho: Sendable {
    public let nome: String
    public let versao: String
    /// A versão do contrato que este app fala: as rotas do aplicativo recusam a antiga.
    public let contrato: Int

    public init(nome: String, versao: String, contrato: Int = 1) {
        self.nome = String(nome.prefix(100))
        self.versao = versao
        self.contrato = contrato
    }
}

/// O acesso deste Mac a uma conta: a entrada pelo navegador, o que fica no Chaveiro e a
/// renovação.
public actor Acesso: PortaDeEntrada, Portador {
    private struct Sessao: Codable {
        /// O serviço que emitiu. Nada do que está aqui vai para outro endereço.
        let origem: String
        let conta: String
        let aparelho: String
        var acesso: String?
        var vence: Date?
        var renovacao: String?
        /// Anotado junto do par antes do pedido de renovação, e retirado quando a resposta é
        /// gravada: quem abrir o app no meio continua a mesma tentativa.
        var renovando: Bool?
        /// O serviço encerrou o acesso. O par fica até uma entrada nova o substituir.
        var pausada: Bool?

        var ativa: Bool { pausada != true && renovacao != nil }
    }

    private struct Renovacao {
        let vez: Int
        let tarefa: Task<Credencial, any Error>
    }

    private struct Espera {
        var tentativa: Tentativa
        let retorno: Retorno
        let prazo: Task<Void, Never>
    }

    private nonisolated static let itemDaSessao = "sessao"
    private static let itemDaInstalacao = "instalacao"
    /// Tudo o que o acesso guarda, para apagar junto com os dados do app.
    public static let itensDoCofre = [itemDaSessao, itemDaInstalacao]
    /// Folga para o acesso não vencer no meio do caminho.
    private static let antecedencia: TimeInterval = 60

    private let origem: URL
    private let aparelho: Aparelho
    private let cofre: any Cofre
    private let validade: Duration
    private let espera: Duration
    private let agora: @Sendable () -> Date
    private let emissao: Emissao
    private let abrir: @Sendable (URL) async -> Void
    private let voltou: @Sendable () async -> Void
    private let aoReceber: @Sendable () async -> Void
    private let aoRetomarLeitura: @Sendable () async -> Void

    private var sessao: Sessao?
    private var leuASessao = false
    /// Par recebido que o Chaveiro ainda não guardou, e o token que ele substitui. Espera aqui:
    /// o primeiro uso dele apaga no serviço a resposta que ainda dá para pedir de novo.
    private var porGravar: (anterior: String, sessao: Sessao)?
    /// O item existe e não abre sem o macOS perguntar.
    private var trancada = false
    private var perguntando = false
    private var valorDaInstalacao: String?
    private var leuAInstalacao = false
    private var aberta: Espera?
    private var trocando = false
    /// A entrada com senha em andamento: cancelar a interrompe na rede.
    private var comSenha: Task<RecusaDaEntrada?, Never>?
    private var aviso: AvisoDoAcesso?
    /// Cada entrada ou cancelamento invalida o que ainda está a caminho dos anteriores.
    private var geracao = 0
    private var renovando: Renovacao?
    private var leitores: [CheckedContinuation<Credencial, any Error>] = []
    private var completarRenovacao = false
    private var perdeuConexao = false
    /// Houve leitura devolvida sem rede. Uma confirmação posterior precisa acordar a tela.
    private var avisarLeituras = false
    private var retomada: Task<Void, Never>?
    private var fatorDeEspera = 2

    public init(
        origem: URL, aparelho: Aparelho, cofre: any Cofre, validade: Duration = .seconds(Tentativa.validade),
        espera: Duration = .seconds(2), agora: @escaping @Sendable () -> Date = Date.init,
        rede: URLSessionConfiguration = .ephemeral, abrir: @escaping @Sendable (URL) async -> Void,
        voltou: @escaping @Sendable () async -> Void = {},
        // Chamado entre receber uma renovação e gravá-la: o ensaio encerra o processo ali.
        aoReceber: @escaping @Sendable () async -> Void = {},
        aoRetomarLeitura: @escaping @Sendable () async -> Void = {}
    ) {
        self.origem = origem
        self.aparelho = aparelho
        self.cofre = cofre
        self.validade = validade
        self.espera = espera
        self.agora = agora
        self.emissao = Emissao(origem: origem, rede: rede)
        self.abrir = abrir
        self.voltou = voltou
        self.aoReceber = aoReceber
        self.aoRetomarLeitura = aoRetomarLeitura
    }

    public func situacao() -> SituacaoDoAcesso {
        if aberta != nil || trocando { return SituacaoDoAcesso(.entrando) }
        guard let guardada = guardada() else {
            return SituacaoDoAcesso(trancada ? .trancado : .entrada, aviso: aviso)
        }
        return SituacaoDoAcesso(guardada.ativa ? .conectado : .pausado, aviso: aviso)
    }

    // MARK: - Entrada

    /// Abre o navegador do sistema. Uma tentativa por vez: a anterior deixa de valer. Com o
    /// acesso trancado, primeiro deixa o macOS perguntar: a pessoa acabou de pedir.
    public func entrar() async -> SituacaoDoAcesso {
        // Com o diálogo aberto, um segundo pedido não abre outro.
        if perguntando { return situacao() }
        let vez = await encerrarTentativa()
        // A entrada pode ser a primeira ação, antes de a tela consultar a situação.
        _ = guardada()
        if trancada, await destrancar() || vez != geracao { return situacao() }
        do {
            let retorno = try await Retorno.abrir { [weak self] alvo, host in
                await self?.chegou(alvo: alvo, host: host, vez: vez) ?? Self.estranho
            }
            guard vez == geracao else {
                await retorno.fechar()
                return situacao()
            }
            let tentativa = Tentativa(porta: retorno.porta, agora: agora())
            let prazo = Task { [weak self, validade] in
                guard (try? await Task.sleep(for: validade)) != nil else { return }
                await self?.vencer(vez)
            }
            aberta = Espera(tentativa: tentativa, retorno: retorno, prazo: prazo)
            await abrir(tentativa.endereco(origem: origem))
        } catch {
            if vez == geracao { aviso = .falhou }
        }
        return situacao()
    }

    /// Verdadeiro quando o que estava guardado abriu e vale para este serviço.
    private func destrancar() async -> Bool {
        perguntando = true
        defer { perguntando = false }
        let cofre = cofre
        // O diálogo segura a linha até a pessoa responder: fora do ator.
        let dados = await withCheckedContinuation { (lida: CheckedContinuation<Data?, Never>) in
            DispatchQueue.global(qos: .userInitiated).async {
                lida.resume(returning: try? cofre.lerPerguntando(Self.itemDaSessao))
            }
        }
        guard let lida = dados.flatMap({ try? JSONDecoder().decode(Sessao.self, from: $0) }),
            lida.origem == origem.absoluteString
        else { return false }
        (sessao, trancada) = (lida, false)
        // Regravado por quem abriu, a próxima execução lê sem perguntar.
        try? gravar(lida)
        return true
    }

    public func cancelar() async -> SituacaoDoAcesso {
        _ = await encerrarTentativa()
        return situacao()
    }

    // MARK: - Entrada com senha (ADR 0141)

    public func opcoesDaEntrada() async -> OpcoesDaEntrada {
        await emissao.opcoes(versao: aparelho.versao, contrato: aparelho.contrato)
    }

    /// O serviço confere a senha e devolve um código, que se troca pelo par como o do navegador.
    /// A senha não é guardada: vive neste pedido. Com o acesso trancado o macOS não é perguntado:
    /// vale a conta que a pessoa digitou, e o par novo substitui o que não abria.
    ///
    /// Cancelada ou substituída, a tentativa volta como `.entrada`, sem recusa.
    public func entrarComSenha(_ pedido: PedidoComSenha) async -> FimDaEntrada {
        // Com o diálogo do Chaveiro aberto, a resposta dele ainda grava o que estava guardado.
        if perguntando { return .acesso(situacao()) }
        let vez = await encerrarTentativa()
        guard vez == geracao else { return .acesso(SituacaoDoAcesso(.entrada)) }
        // Gravado antes do primeiro pedido: repetir é o mesmo aparelho.
        guard let instalacao = try? instalacao() else { return .recusa(.semCofre) }
        // Só o verificador interessa: ninguém ouve no endereço de retorno.
        let tentativa = Tentativa(porta: Emissao.portaDoAplicativo, agora: agora())
        trocando = true
        let naRede = Task { await self.concluir(pedido, tentativa, instalacao, vez) }
        comSenha = naRede
        let fim = await naRede.value
        // Cancelaram, ou outra entrada começou: o que voltou não é para ninguém.
        guard vez == geracao else { return .acesso(SituacaoDoAcesso(.entrada)) }
        (trocando, comSenha) = (false, nil)
        if let recusa = fim { return .recusa(recusa) }
        return .acesso(situacao())
    }

    /// Nulo quando o par está guardado. Depois de um cancelamento, o valor não é lido.
    private func concluir(
        _ pedido: PedidoComSenha, _ tentativa: Tentativa, _ instalacao: String, _ vez: Int
    ) async -> RecusaDaEntrada? {
        let codigo: String
        let conta: String
        switch await emissao.entrar(
            pedido, desafio: tentativa.desafio, fuso: pedido.fuso ?? TimeZone.current.identifier,
            versao: aparelho.versao, contrato: aparelho.contrato)
        {
        case .recusa(let recusa): return recusa
        case .codigo(let novo, let daConta): (codigo, conta) = (novo, daConta)
        }
        guard vez == geracao else { return nil }
        let (nova, falha) = await trocarCodigo(codigo, tentativa, instalacao)
        guard vez == geracao else { return nil }
        guard let nova else { return falha == .semInternet ? .semInternet : .indisponivel }
        guard nova.conta == conta else { return .indisponivel }
        guard (try? gravar(nova)) != nil else { return .semCofre }
        return nil
    }

    public func recuperarSenha(email: String, desafio: DesafioRespondido?) async -> RecusaDaEntrada? {
        await emissao.recuperar(
            email: email, desafio: desafio, versao: aparelho.versao, contrato: aparelho.contrato)
    }

    // MARK: - Saída

    public func contaGuardada() -> String? { guardada()?.conta }

    public func encerrarNoServico() async -> Bool {
        // Sem acesso guardado, ou já encerrado por lá, não há o que pedir.
        guard let guardada = guardada() else { return !trancada }
        guard guardada.ativa else { return true }
        do {
            var atual = try await credencial()
            var fim = await emissao.encerrarAparelho(atual.token)
            if fim == .recusado {
                atual = try await recusada(atual.token)
                fim = await emissao.encerrarAparelho(atual.token)
            }
            return fim == .encerrado
        } catch {
            // Recusada a renovação, o serviço já tinha encerrado.
            let falha = error as? FalhaDeAcesso
            return falha == .semSessao || falha == .contaExcluida
        }
    }

    /// Só o que é da conta sai. O valor de instalação é deste Mac e continua: é por ele que o
    /// serviço reconhece o mesmo aparelho na próxima entrada.
    public func sair() async throws {
        _ = await encerrarTentativa()
        try cofre.apagar(Self.itemDaSessao)
        (sessao, leuASessao, trancada, porGravar) = (nil, true, false, nil)
    }

    /// Devolve a vez nova, que é a única que vale dali em diante.
    private func encerrarTentativa() async -> Int {
        geracao += 1
        let vez = geracao
        renovando?.tarefa.cancel()
        comSenha?.cancel()
        comSenha = nil
        limparRetomada()
        entregarAosLeitores(.failure(FalhaDeAcesso.semSessao))
        (trocando, aviso) = (false, nil)
        await fecharPorta()
        return vez
    }

    private func fecharPorta() async {
        guard let anterior = aberta else { return }
        aberta = nil
        anterior.prazo.cancel()
        await anterior.retorno.fechar()
    }

    private func vencer(_ vez: Int) async {
        guard vez == geracao, aberta != nil else { return }
        aviso = .vencida
        await fecharPorta()
    }

    private static let estranho = Retorno.Pagina(status: 404, texto: "Este endereço não vale mais.")

    private func chegou(alvo: String, host: String?, vez: Int) -> Retorno.Pagina {
        guard vez == geracao, let tentativa = aberta?.tentativa else { return Self.estranho }
        let texto: String
        switch tentativa.ler(alvo: alvo, host: host, agora: agora()) {
        case .ignorado: return Self.estranho
        case .codigo(let codigo):
            // A tentativa acaba aqui, antes de qualquer espera: o código vale uma vez.
            trocando = true
            texto = "Entrada recebida."
            Task { await self.trocar(codigo, tentativa, vez) }
        case .recusado: (aviso, texto) = (.recusada, "Acesso não autorizado.")
        case .falhou: (aviso, texto) = (.falhou, "Não foi possível entrar.")
        case .vencido: (aviso, texto) = (.vencida, "O pedido de entrada venceu.")
        }
        let (anterior, semTroca) = (aberta, !trocando)
        aberta = nil
        anterior?.prazo.cancel()
        Task {
            await anterior?.retorno.fechar()
            // Com troca a caminho, o app só vem para a frente quando ela terminar.
            if semTroca { await self.voltou() }
        }
        return Retorno.Pagina(status: 200, texto: texto)
    }

    private func trocar(_ codigo: String, _ tentativa: Tentativa, _ vez: Int) async {
        var falha: AvisoDoAcesso? = .falhou
        var nova: Sessao?
        if let instalacao = try? instalacao() {
            (nova, falha) = await trocarCodigo(codigo, tentativa, instalacao)
        }
        // Cancelaram enquanto a troca estava fora: o que voltou não é para ninguém.
        guard vez == geracao else { return }
        if let nova, (try? gravar(nova)) != nil { falha = nil } else { falha = falha ?? .falhou }
        (trocando, aviso) = (false, falha)
        await voltou()
    }

    /// O código pelo par deste aparelho. Sem sessão, a falha diz o que contar à pessoa.
    private func trocarCodigo(_ codigo: String, _ tentativa: Tentativa, _ instalacao: String) async
        -> (Sessao?, AvisoDoAcesso?)
    {
        let resposta = await emissao.pedir([
            "grant_type": "authorization_code", "client_id": Tentativa.aplicativo, "code": codigo,
            "code_verifier": tentativa.verificador, "redirect_uri": tentativa.retorno,
            "installation_id": instalacao, "device_name": aparelho.nome, "app_version": aparelho.versao,
        ])
        switch resposta {
        case .tokens(let tokens):
            guard let conta = tokens.conta, let id = tokens.aparelho else { return (nil, .falhou) }
            let nova = Sessao(
                origem: origem.absoluteString, conta: conta, aparelho: id, acesso: tokens.acesso,
                vence: agora().addingTimeInterval(tokens.segundos), renovacao: tokens.renovacao)
            return (nova, nil)
        case .semInternet: return (nil, .semInternet)
        case .recusada, .semResposta, .contaExcluida, .contaSuspensa: return (nil, .falhou)
        }
    }

    // MARK: - Uso e renovação

    public func conta() -> String? {
        guard let guardada = guardada(), guardada.ativa else { return nil }
        return guardada.conta
    }

    private func credencial(_ token: String, da sessao: Sessao) -> Credencial {
        Credencial(
            token: token, conta: sessao.conta,
            segredos: [token, sessao.renovacao, instalacaoGuardada()].compactMap { $0 })
    }

    public func credencial() async throws -> Credencial { try await credencial(lendo: false) }

    public func credencialParaLeitura() async throws -> Credencial { try await credencial(lendo: true) }

    private func credencial(lendo: Bool) async throws -> Credencial {
        guard let guardada = guardada(), guardada.ativa else { throw FalhaDeAcesso.semSessao }
        // Renovação começada e sem resposta gravada é continuada antes de qualquer pedido.
        if guardada.renovando != true, let acesso = guardada.acesso, let vence = guardada.vence,
            vence.timeIntervalSince(agora()) > Self.antecedencia
        {
            return credencial(acesso, da: guardada)
        }
        return try await renovar(lendo: lendo)
    }

    /// O serviço não aceitou este token. Se ele ainda é o atual, renova; se outro pedido já
    /// renovou, devolve o novo.
    public func recusada(_ token: String) async throws -> Credencial {
        if guardada()?.acesso == token { return try await renovar(lendo: false) }
        return try await credencial()
    }

    public func recusadaParaLeitura(_ token: String) async throws -> Credencial {
        if guardada()?.acesso == token { return try await renovar(lendo: true) }
        return try await credencialParaLeitura()
    }

    /// O serviço recusou um token recém-renovado: o acesso acabou.
    public func encerrado(_ token: String) {
        if guardada()?.acesso == token { pausar() }
    }

    private func renovar(lendo: Bool) async throws -> Credencial {
        if let renovando, renovando.vez != geracao {
            // A entrada nova não começa outra renovação enquanto a velha ainda sai da rede.
            _ = await renovando.tarefa.result
            return try await credencial(lendo: lendo)
        }
        if lendo && perdeuConexao {
            avisarLeituras = true
            throw FalhaDeAcesso.semInternet
        }
        if !lendo {
            retomada?.cancel()
            retomada = nil
            completarRenovacao = true
        }
        let tarefa = renovando?.tarefa ?? iniciarRenovacao(completa: true)
        if !lendo { return try await tarefa.value }
        return try await withCheckedThrowingContinuation { leitores.append($0) }
    }

    private func iniciarRenovacao(completa: Bool) -> Task<Credencial, any Error> {
        let vez = geracao
        completarRenovacao = completa
        let tarefa = Task {
            do {
                let credencial = try await self.renovarAgora(vez: vez)
                self.terminarRenovacao(.success(credencial), vez: vez)
                return credencial
            } catch {
                self.terminarRenovacao(.failure(error), vez: vez)
                throw error
            }
        }
        renovando = Renovacao(vez: vez, tarefa: tarefa)
        return tarefa
    }

    private func entregarAosLeitores(_ resultado: Result<Credencial, any Error>) {
        let aguardando = leitores
        leitores.removeAll()
        for leitor in aguardando { leitor.resume(with: resultado) }
    }

    private func limparRetomada() {
        retomada?.cancel()
        retomada = nil
        perdeuConexao = false
        avisarLeituras = false
        fatorDeEspera = 2
    }

    private func terminarRenovacao(_ resultado: Result<Credencial, any Error>, vez: Int) {
        if renovando?.vez == vez { renovando = nil }
        guard vez == geracao else { return }
        entregarAosLeitores(resultado)
        guard avisarLeituras else { limparRetomada(); return }
        switch resultado {
        case .failure(let erro as FalhaDeAcesso) where erro == .semInternet:
            let atraso = espera * fatorDeEspera
            fatorDeEspera = min(fatorDeEspera * 2, 16)
            retomada = Task { [weak self] in
                guard (try? await Task.sleep(for: atraso)) != nil else { return }
                await self?.retomarLeitura(vez)
            }
        case .success, .failure(FalhaDeAcesso.semSessao):
            limparRetomada()
            Task {
                guard vez == self.geracao else { return }
                await self.aoRetomarLeitura()
            }
        default:
            limparRetomada()
        }
    }

    private func retomarLeitura(_ vez: Int) {
        guard vez == geracao, renovando == nil, guardada()?.ativa == true else { return }
        retomada = nil
        _ = iniciarRenovacao(completa: false)
    }

    private func renovarAgora(vez: Int) async throws -> Credencial {
        guard vez == geracao, !Task.isCancelled else { throw FalhaDeAcesso.semSessao }
        guard var anotada = guardada(), anotada.ativa, let token = anotada.renovacao else {
            throw FalhaDeAcesso.semSessao
        }
        if let porGravar, porGravar.anterior == token { return try guardarEEntregar(porGravar.sessao) }
        // Antes do pedido: o serviço pode trocar o par e o app fechar antes de gravar o novo. Sem
        // poder anotar, também não se poderia gravar a resposta, e não se pede.
        anotada.renovando = true
        do { try gravar(anotada) } catch { throw FalhaDeAcesso.semResposta }
        let campos = [
            "grant_type": "refresh_token", "client_id": Tentativa.aplicativo, "refresh_token": token,
        ]
        // Sem resposta, o serviço pode ter trocado o token: dentro da folga dele, o mesmo pedido
        // recebe o mesmo par. Uma recusa pode ser o primeiro pedido ainda em curso: só a segunda
        // encerra.
        var (recusas, perdidas) = (0, 0)
        var resposta: Emissao.Resposta
        while true {
            resposta = await pedir(campos, para: anotada)
            guard vez == geracao, !Task.isCancelled else { throw FalhaDeAcesso.semSessao }
            switch resposta {
            case .recusada: recusas += 1
            case .semInternet:
                perdidas += 1
                perdeuConexao = true
                if !leitores.isEmpty { avisarLeituras = true }
                entregarAosLeitores(.failure(FalhaDeAcesso.semInternet))
            case .semResposta: perdidas += 1
            case .tokens, .contaExcluida, .contaSuspensa: break
            }
            if case .tokens = resposta { break }
            // Definitiva: não há o que tentar de novo.
            if case .contaExcluida = resposta { break }
            if case .contaSuspensa = resposta { break }
            if recusas == 2 || perdidas == 2 { break }
            if case .semInternet = resposta, !completarRenovacao { break }
            try await Task.sleep(for: espera)
        }
        if case .tokens = resposta { await aoReceber() }
        // Enquanto esperava, outra entrada pode ter tomado o lugar desta.
        guard vez == geracao, !Task.isCancelled,
            var atual = self.sessao, atual.ativa, atual.renovacao == token
        else {
            throw FalhaDeAcesso.semSessao
        }
        switch resposta {
        case .tokens(let tokens):
            (atual.acesso, atual.renovacao, atual.renovando) = (tokens.acesso, tokens.renovacao, nil)
            atual.vence = agora().addingTimeInterval(tokens.segundos)
            porGravar = (token, atual)
            return try guardarEEntregar(atual)
        case .recusada where recusas == 2:
            pausar()
            throw FalhaDeAcesso.semSessao
        case .semInternet: throw FalhaDeAcesso.semInternet
        // O acesso não é pausado: é pela conta guardada que o app acha a cópia a apagar.
        case .contaExcluida: throw FalhaDeAcesso.contaExcluida
        case .contaSuspensa: throw FalhaDeAcesso.contaSuspensa
        case .recusada, .semResposta: throw FalhaDeAcesso.semResposta
        }
    }

    /// Só entrega o par depois de guardado. Sem isso, fechar o app deixaria no Chaveiro um par que
    /// o serviço já não aceita.
    private func guardarEEntregar(_ nova: Sessao) throws -> Credencial {
        guard let acesso = nova.acesso, (try? gravar(nova)) != nil else { throw FalhaDeAcesso.semResposta }
        porGravar = nil
        return credencial(acesso, da: nova)
    }

    /// Uma renovação que diga outra conta ou outro aparelho não é desta sessão.
    private func pedir(_ campos: [String: String], para sessao: Sessao) async -> Emissao.Resposta {
        let resposta = await emissao.pedir(campos)
        guard case .tokens(let tokens) = resposta else { return resposta }
        let daqui = (tokens.conta ?? sessao.conta) == sessao.conta
            && (tokens.aparelho ?? sessao.aparelho) == sessao.aparelho
        return daqui ? resposta : .semResposta
    }

    // MARK: - Chaveiro

    private func guardada() -> Sessao? {
        // Uma leitura por execução, mesmo que falhe: assinado localmente, o app de uma versão
        // nova não lê o item da anterior, e cada tentativa pode ser uma pergunta do macOS.
        if !leuASessao {
            leuASessao = true
            do {
                if let dados = try cofre.ler(Self.itemDaSessao) {
                    let lida = try JSONDecoder().decode(Sessao.self, from: dados)
                    if lida.origem == origem.absoluteString { sessao = lida }
                }
            } catch {
                trancada = true
            }
        }
        return sessao
    }

    private func gravar(_ nova: Sessao) throws {
        try cofre.guardar(JSONEncoder().encode(nova), em: Self.itemDaSessao)
        (sessao, leuASessao, trancada) = (nova, true, false)
    }

    /// Para o envio, sem apagar nada: o par, a conta, o aparelho e o que espera para ser enviado
    /// ficam. Quem substitui o par é a entrada nova, e quem o apaga é sair.
    private func pausar() {
        guard var parada = sessao else { return }
        (parada.pausada, parada.renovando) = (true, nil)
        sessao = parada
        // Se o Chaveiro falhar, a próxima execução pergunta ao serviço e é recusada de novo.
        try? gravar(parada)
    }

    private func instalacaoGuardada() -> String? {
        if !leuAInstalacao {
            leuAInstalacao = true
            let dados = (try? cofre.ler(Self.itemDaInstalacao)).flatMap { $0 }
            // O que não tem o formato não é o valor que o app sorteou: vale como ausente.
            valorDaInstalacao = dados.map { String(decoding: $0, as: UTF8.self) }.flatMap { texto in
                Expressao.casa(texto, #"\A[A-Za-z0-9_-]{43}\z"#) ? texto : nil
            }
        }
        return valorDaInstalacao
    }

    /// 256 bits sorteados uma vez. É o que faz o serviço reconhecer este Mac ao entrar de novo.
    /// Sem item, ou com um que não abre, nasce outro: o serviço o trata como aparelho novo.
    private func instalacao() throws -> String {
        if let guardada = instalacaoGuardada() { return guardada }
        let nova = Tentativa.base64url(Tentativa.sortear(32))
        try cofre.guardar(Data(nova.utf8), em: Self.itemDaInstalacao)
        valorDaInstalacao = nova
        return nova
    }
}
