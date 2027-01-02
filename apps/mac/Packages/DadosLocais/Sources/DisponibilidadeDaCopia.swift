/// Estado que a casca pode apresentar depois de ler a cópia do titular da janela.
public enum DisponibilidadeDaCopia: Equatable {
    case preparando(ultimaAtualizacao: String?)
    case disponivel(ultimaAtualizacao: String)
    case precisaRecarregar(ultimaAtualizacao: String?, registrosIlegiveis: Int)
    case precisaAtualizar(ultimaAtualizacao: String?)

    public init(leitura: LeituraDaCopia?) {
        guard let leitura else {
            self = .preparando(ultimaAtualizacao: nil)
            return
        }
        let estado = leitura.estado
        if leitura.ilegiveis > 0 {
            self = .precisaRecarregar(
                ultimaAtualizacao: estado.ultimaAtualizacao, registrosIlegiveis: leitura.ilegiveis)
        } else if leitura.precisaAtualizar {
            self = .precisaAtualizar(ultimaAtualizacao: estado.ultimaAtualizacao)
        } else if leitura.conferida, estado.cursor != nil, estado.emPreparo == nil,
                  let hora = estado.ultimaAtualizacao {
            self = .disponivel(ultimaAtualizacao: hora)
        } else {
            // Durante a recarga, o horário ainda é o da cópia publicada que a pessoa pode ler.
            self = .preparando(ultimaAtualizacao: estado.ultimaAtualizacao)
        }
    }
}
