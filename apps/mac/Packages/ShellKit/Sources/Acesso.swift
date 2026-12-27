import Foundation

/// Onde o acesso deste Mac está. É o que a ponte conta à página, e nada além disto.
public enum EstadoDoAcesso: String, Sendable {
    /// Não há serviço publicado para entrar.
    case indisponivel
    /// A conta de ensaio, que entra sozinha.
    case automatico
    case entrada
    case entrando
    case conectado
    case pausado
    /// O que está guardado não abre sem o macOS perguntar, e só a pessoa pode pedir isso.
    case trancado
}

public enum AvisoDoAcesso: String, Sendable {
    case recusada
    case vencida
    case semInternet = "sem_internet"
    case falhou
}

public struct SituacaoDoAcesso: Equatable, Sendable {
    public let estado: EstadoDoAcesso
    public let aviso: AvisoDoAcesso?

    public init(_ estado: EstadoDoAcesso, aviso: AvisoDoAcesso? = nil) {
        self.estado = estado
        self.aviso = aviso
    }
}

/// O que a janela pede sobre a entrada.
public protocol PortaDeEntrada: Sendable {
    /// A conta do acesso que vale agora. Nulo sem entrada pelo navegador.
    func conta() async -> String?
    func situacao() async -> SituacaoDoAcesso
    func entrar() async -> SituacaoDoAcesso
    func cancelar() async -> SituacaoDoAcesso
    /// A conta do que este Mac guarda, mesmo com o acesso encerrado: é dela que se sai.
    func contaGuardada() async -> String?
    /// Pede ao serviço que encerre este aparelho, antes de o acesso sair do Mac. Falso: o serviço
    /// não confirmou, e o aparelho pode continuar na lista dele.
    func encerrarNoServico() async -> Bool
    /// Apaga o acesso guardado deste Mac.
    func sair() async throws
}

/// O que um pedido leva. Só a rede nativa o vê; nunca a página.
public struct Credencial: Sendable {
    public let token: String
    public let conta: String
    /// Tudo o que é segredo quando esta credencial sai: o que voltar do pedido não pode repetir.
    public let segredos: [String]

    public init(token: String, conta: String, segredos: [String]? = nil) {
        self.token = token
        self.conta = conta
        self.segredos = segredos ?? [token]
    }
}

public enum FalhaDeAcesso: Error, Equatable, Sendable {
    /// Acesso vencido ou encerrado: parado até entrar de novo, sem apagar nada.
    case semSessao
    case semInternet
    case semResposta
    /// O serviço excluiu a conta: a cópia dela sai deste Mac.
    case contaExcluida
    /// Exclusão pedida e ainda no prazo: nada é apagado, e desistir é pela web.
    case contaSuspensa
}

/// De onde o cliente da API tira a credencial de cada pedido.
public protocol Portador: Sendable {
    /// A conta deste Mac, sem rede. Nulo quando não há acesso para usar.
    func conta() async -> String?
    func credencial() async throws -> Credencial
    func credencialParaLeitura() async throws -> Credencial
    /// O serviço não aceitou este token: devolve um que valha, renovando se ele ainda for o atual.
    func recusada(_ token: String) async throws -> Credencial
    func recusadaParaLeitura(_ token: String) async throws -> Credencial
    /// O serviço recusou também o token recém-renovado.
    func encerrado(_ token: String) async
}

public extension Portador {
    func credencialParaLeitura() async throws -> Credencial { try await credencial() }
    func recusadaParaLeitura(_ token: String) async throws -> Credencial { try await recusada(token) }
}
