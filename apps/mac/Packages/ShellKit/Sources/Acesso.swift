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

public struct DesafioRespondido: Sendable, Equatable {
    public let token: String
    public let resposta: String

    public init(token: String, resposta: String) {
        (self.token, self.resposta) = (token, resposta)
    }
}

/// O que a tela manda para entrar ou criar a conta. A senha só existe em memória, até o pedido
/// sair: não se escreve em lugar nenhum, nem quando alguém imprime o pedido.
public struct PedidoComSenha: Sendable, Equatable, CustomStringConvertible,
    CustomDebugStringConvertible, CustomReflectable
{
    /// Só na conta nova.
    public let nome: String?
    public let email: String
    public let senha: String
    /// A versão de cada texto que a pessoa leu e marcou.
    public let aceite: [String: Int]?
    public let desafio: DesafioRespondido?
    /// Nulo usa o fuso deste Mac.
    public let fuso: String?

    public init(
        nome: String? = nil, email: String, senha: String, aceite: [String: Int]? = nil,
        desafio: DesafioRespondido? = nil, fuso: String? = nil
    ) {
        (self.nome, self.email, self.senha) = (nome, email, senha)
        (self.aceite, self.desafio, self.fuso) = (aceite, desafio, fuso)
    }

    public var description: String { nome == nil ? "entrada com senha" : "conta nova com senha" }
    public var debugDescription: String { description }
    public var customMirror: Mirror { Mirror(self, children: [:]) }
}

public struct TextoVigente: Sendable, Equatable {
    public let documento: String
    public let versao: Int

    public init(documento: String, versao: Int) {
        (self.documento, self.versao) = (documento, versao)
    }
}

/// Os textos que a pessoa abre antes de marcar o aceite. A lista é fechada: a página escolhe o
/// nome, nunca o endereço.
public enum DocumentoDoApp: String, Sendable {
    case termos, privacidade
}

/// Por que a entrada não passou.
public struct RecusaDaEntrada: Sendable, Equatable {
    public struct Desafio: Sendable, Equatable {
        public let token: String
        public let pergunta: String

        public init(token: String, pergunta: String) {
            (self.token, self.pergunta) = (token, pergunta)
        }
    }

    public let codigo: String
    public let mensagem: String
    public let campo: String?
    public let desafio: Desafio?
    public let textos: [TextoVigente]?

    public init(
        codigo: String, mensagem: String, campo: String? = nil, desafio: Desafio? = nil,
        textos: [TextoVigente]? = nil
    ) {
        (self.codigo, self.mensagem, self.campo) = (codigo, mensagem, campo)
        (self.desafio, self.textos) = (desafio, textos)
    }

    public static let indisponivel = RecusaDaEntrada(
        codigo: "indisponivel", mensagem: "Não foi possível concluir agora. Tente de novo.")
}

public enum OpcoesDaEntrada: Sendable, Equatable {
    /// `semEnvio`: o serviço não tem por onde mandar e-mail, e nenhuma tela promete mensagem.
    case abertas(cadastro: Bool, textos: [TextoVigente], semEnvio: Bool = false)
    case recusa(RecusaDaEntrada)
}

/// Como terminou um pedido com senha.
public enum FimDaEntrada: Sendable, Equatable {
    case acesso(SituacaoDoAcesso)
    case recusa(RecusaDaEntrada)
}

/// O que a janela pede sobre a entrada.
public protocol PortaDeEntrada: Sendable {
    /// Se dá para criar conta por aqui e quais textos a pessoa aceita.
    func opcoesDaEntrada() async -> OpcoesDaEntrada
    /// Com nome no pedido, cria a conta; sem nome, entra numa que existe.
    func entrarComSenha(_ pedido: PedidoComSenha) async -> FimDaEntrada
    /// Nulo quando o serviço recebeu o pedido do link. A resposta não diz se o e-mail tem conta.
    func recuperarSenha(email: String, desafio: DesafioRespondido?) async -> RecusaDaEntrada?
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

/// Onde não há conta a abrir com senha: o ensaio, que entra sozinho, e o app sem serviço.
public extension PortaDeEntrada {
    func opcoesDaEntrada() async -> OpcoesDaEntrada { .recusa(.indisponivel) }
    func entrarComSenha(_ pedido: PedidoComSenha) async -> FimDaEntrada { .recusa(.indisponivel) }
    func recuperarSenha(email: String, desafio: DesafioRespondido?) async -> RecusaDaEntrada? {
        .indisponivel
    }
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
