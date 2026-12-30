import Foundation
import ResumoWidget
import ShellKit
import WidgetKit

/// O grupo só existe em app assinado e configurado pela equipe responsável.
@MainActor
final class WidgetNoMac {
    private let arquivo: ArquivoDoWidget
    private let preferencias: UserDefaults
    private let recarregar: @MainActor () -> Void
    private let chave = "widgetMostrarTitulos"

    init?(grupo: String?, preferencias: UserDefaults = .standard) {
        guard let grupo, !grupo.isEmpty,
              let pasta = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: grupo) else { return nil }
        arquivo = ArquivoDoWidget(pasta: pasta.appendingPathComponent("widget", isDirectory: true))
        self.preferencias = preferencias
        self.recarregar = { WidgetCenter.shared.reloadAllTimelines() }
    }

    /// Pasta e notificação injetadas só para provas sem grupo Apple.
    init(pastaDeTeste: URL, preferencias: UserDefaults, recarregar: @escaping @MainActor () -> Void) {
        arquivo = ArquivoDoWidget(pasta: pastaDeTeste)
        self.preferencias = preferencias
        self.recarregar = recarregar
    }

    var mostrarTitulos: Bool { preferencias.bool(forKey: chave) }

    func escolherTitulos(_ mostrar: Bool) throws {
        // Retira a versão antiga antes de gravar a preferência que restringe o conteúdo.
        defer { recarregar() }
        try arquivo.limpar()
        preferencias.set(mostrar, forKey: chave)
    }

    func titularParaAbrir(_ id: String) -> String? {
        guard let resumo = arquivo.ler(agora: Date()), resumo.tarefas.contains(where: { $0.id == id }) else { return nil }
        return resumo.titular
    }

    func permiteAbrir(_ id: String, titular: String) -> Bool {
        arquivo.permiteAbrir(id, titular: titular, agora: Date())
    }

    func limpar() throws {
        defer { recarregar() }
        try arquivo.limpar()
    }

    func publicar(_ resumo: ResumoDaBarra, ate: Date, atualizado: Date) throws {
        defer { recarregar() }
        let tarefas = resumo.tarefas.map { ResumoWidget.Tarefa(id: $0.id, titulo: $0.titulo) }
        // O motor só entrega título próprio, e apenas a preferência autoriza gravá-lo.
        let proximo = (resumo.proximoDaCopia ? resumo.proximo : nil).map { ResumoWidget.Compromisso(horario: $0.inicio, titulo: resumo.tituloProprio, copiado: $0.copiado) }
        let dados = ResumoWidget(titular: resumo.titular, atualizado: atualizado, validoAte: ate,
                                  abertas: resumo.abertas, concluidas: resumo.concluidas,
                                  tarefas: tarefas, proximo: proximo, semInternet: resumo.semInternet)
        try arquivo.publicar(dados, mostrarTitulos: mostrarTitulos)
    }
}
