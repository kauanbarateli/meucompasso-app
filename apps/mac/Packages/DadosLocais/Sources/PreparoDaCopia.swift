import Foundation

public enum ResultadoDoPreparo: Equatable, Sendable {
    case pronta
    case interrompida(codigo: String)
}

/// A janela decide quando preparar. O transporte fica preso à conta da tela e o armazém
/// grava a página e o cursor antes de pedir a próxima.
@MainActor
public final class PreparoDaCopia {
    private static let limiteDePedidos = 48
    private static let esperasDaRecarga: [Duration] = [.milliseconds(100), .milliseconds(200), .milliseconds(400)]
    private let copia: CopiaPorTitular
    private let esperar: (Duration) async throws -> Void
    private let receber: (PedidoDeCopia) async -> RecebimentoDaConta
    private var preparando = false

    public init(
        copia: CopiaPorTitular,
        esperar: @escaping (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
        receber: @escaping (PedidoDeCopia) async -> RecebimentoDaConta
    ) {
        self.copia = copia
        self.esperar = esperar
        self.receber = receber
    }

    public func ler() throws -> LeituraDaCopia? {
        guard let geracao = try copia.abrir() else { return nil }
        return try ArmazemDaCopia(banco: geracao.abrirCopia()).ler()
    }

    public func sincronizar(recuperando: Bool = false) async throws -> ResultadoDoPreparo {
        guard !preparando else { return .interrompida(codigo: "preparando") }
        preparando = true
        defer { preparando = false }
        var geracao: GeracaoDaCopia?
        var armazem: ArmazemDaCopia?
        var reparando = false
        var apontadorDanificado = false
        var reiniciarDepoisDe: Int?
        var esperas = Self.esperasDaRecarga.makeIterator()
        var pedidos = 0
        while !Task.isCancelled {
            guard pedidos < Self.limiteDePedidos else { return .interrompida(codigo: "limite_da_carga") }
            do {
                let preparada: GeracaoDaCopia
                if let geracao {
                    preparada = geracao
                } else {
                    preparada = try apontadorDanificado
                        ? copia.refazerApontadorDoPreparo(recuperando: recuperando)
                        : copia.preparar(recuperando: recuperando)
                    geracao = preparada
                    reparando = apontadorDanificado || preparada.temReparo
                }
                let aberto: ArmazemDaCopia
                if let armazem {
                    aberto = armazem
                } else {
                    let banco = try reparando ? preparada.abrirReparo() : preparada.abrirCopia()
                    aberto = ArmazemDaCopia(banco: banco)
                    let antes = try aberto.ler()
                    if antes.ilegiveis > 0 { throw FalhaDaCopia.cargaDanificada }
                    try aberto.conferirCargaEmAndamento(antes.estado)
                    if antes.conferida && antes.estado.emPreparo == nil {
                        // O processo pode ter fechado entre o commit SQLite e a troca do arquivo.
                        if reparando { try preparada.publicarReparo() }
                        try copia.publicar(preparada)
                        if reparando { return .pronta }
                    }
                    armazem = aberto
                }
                if let paginas = reiniciarDepoisDe {
                    reiniciarDepoisDe = nil
                    try aberto.reiniciarCarga(depoisDe: paginas)
                }
                pedidos += 1
                if let resultado = try await avancar(aberto, geracao: preparada, marcos: aberto.marcos(),
                                                     reparando: reparando) {
                    return resultado
                }
            } catch {
                let codigo: String
                switch error {
                case Reinicio.cursorVencido(let paginas):
                    reiniciarDepoisDe = paginas
                    codigo = "sem_resposta"
                case FalhaDaCopia.apontadorDoPreparoDanificado:
                    geracao = nil
                    armazem = nil
                    reiniciarDepoisDe = nil
                    apontadorDanificado = true
                    codigo = "copia_danificada"
                case _ where geracao != nil && Self.danoNaCarga(error):
                    armazem = nil
                    if reparando { try geracao?.descartarReparo() }
                    reparando = true
                    codigo = "copia_danificada"
                default:
                    if geracao == nil, let resultado = try await exclusaoComChaveInacessivel() { return resultado }
                    throw error
                }
                guard let atraso = esperas.next() else { return .interrompida(codigo: codigo) }
                guard let identidade = try copia.identidadeDoPreparo() else { break }
                do {
                    try await esperar(atraso)
                } catch is CancellationError {
                    break
                }
                guard try preparoContinua(identidade, geracao: geracao) else { break }
            }
        }
        return .interrompida(codigo: "cancelada")
    }

    private enum Reinicio: Error { case cursorVencido(depoisDe: Int) }

    private static func danoNaCarga(_ falha: Error) -> Bool {
        switch falha {
        case let banco as FalhaDoBancoLocal: banco.arquivoDanificado
        case FalhaDaCopia.cargaDanificada, FalhaDaCopia.titularDaCopiaIncorreto, is DecodingError: true
        default: false
        }
    }

    private func preparoContinua(
        _ identidade: CopiaPorTitular.IdentidadeDoPreparo?, geracao: GeracaoDaCopia? = nil
    ) throws -> Bool {
        guard !Task.isCancelled, geracao?.existe != false else { return false }
        return try copia.identidadeDoPreparo() == identidade
    }

    private func exclusaoComChaveInacessivel() async throws -> ResultadoDoPreparo? {
        // Uma exclusão do serviço ainda precisa chegar quando a chave local não abre.
        let identidade = try copia.identidadeDoPreparo()
        let recebimento = await receber(PedidoDeCopia(cursor: nil, titular: copia.titular))
        guard try preparoContinua(identidade) else { return .interrompida(codigo: "cancelada") }
        guard recebimento.titular == copia.titular, case .falha("conta_excluida") = recebimento.resposta
        else { return nil }
        try copia.excluirConfirmada()
        return .interrompida(codigo: "conta_excluida")
    }

    private func avancar(
        _ armazem: ArmazemDaCopia, geracao: GeracaoDaCopia, marcos: EstadoDaCopia, reparando: Bool
    ) async throws -> ResultadoDoPreparo? {
        guard let identidade = try copia.identidadeDoPreparo(), geracao.existe else {
            return .interrompida(codigo: "cancelada")
        }
        let recebimento = await receber(PedidoDeCopia(cursor: marcos.cursor, titular: copia.titular))
        guard try preparoContinua(identidade, geracao: geracao) else { return .interrompida(codigo: "cancelada") }
        if recebimento.titular == nil, case .falha(let codigo) = recebimento.resposta,
            RespostaDaCopia.falhasSemTitular.contains(codigo)
        {
            return .interrompida(codigo: codigo)
        }
        guard let titular = recebimento.titular, titular == copia.titular else {
            return .interrompida(codigo: "sem_sessao")
        }
        switch recebimento.resposta {
        case .falha(let codigo):
            if codigo == "conta_excluida" { try copia.excluirConfirmada() }
            return .interrompida(codigo: codigo)
        case .cursorVencido:
            guard marcos.cursor != nil else { return .interrompida(codigo: "sem_resposta") }
            throw Reinicio.cursorVencido(depoisDe: marcos.paginas)
        case .pagina(let pagina):
            guard pagina.cursor != marcos.cursor || (!pagina.snapshot && !pagina.has_more) else {
                return .interrompida(codigo: "sem_resposta")
            }
            guard try armazem.gravar(pagina, titular: titular, depoisDe: marcos.paginas) else { return nil }
            if !pagina.has_more {
                if pagina.snapshot, try armazem.ler().conferida {
                    if reparando {
                        try geracao.publicarReparo()
                        try copia.publicar(geracao)
                        return .pronta
                    }
                    try copia.publicar(geracao)
                }
                if !pagina.snapshot { return .pronta }
            }
        }
        return nil
    }
}
