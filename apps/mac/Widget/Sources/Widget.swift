import Foundation
import ResumoWidget
import ShellKit
import SwiftUI
import WidgetKit

private struct Entrada: TimelineEntry {
    let date: Date
    let resumo: ResumoWidget?
}

private struct Provedor: TimelineProvider {
    private func ler(_ agora: Date) -> ResumoWidget? {
        guard let grupo = Bundle.main.object(forInfoDictionaryKey: "GrupoDoWidget") as? String,
              let pasta = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: grupo) else { return nil }
        return ArquivoDoWidget(pasta: pasta.appendingPathComponent("widget", isDirectory: true)).ler(agora: agora)
    }
    func placeholder(in context: Context) -> Entrada { Entrada(date: Date(), resumo: nil) }
    func getSnapshot(in context: Context, completion: @escaping (Entrada) -> Void) {
        let agora = Date()
        completion(Entrada(date: agora, resumo: ler(agora)))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entrada>) -> Void) {
        let agora = Date()
        let resumo = ler(agora)
        let primeiro = Entrada(date: agora, resumo: resumo)
        if let resumo {
            let vencida = Entrada(date: resumo.validoAte, resumo: nil)
            completion(Timeline(entries: [primeiro, vencida], policy: .atEnd))
        } else {
            completion(Timeline(entries: [primeiro], policy: .never))
        }
    }
}

private struct Visao: View {
    @Environment(\.widgetFamily) private var familia
    let entrada: Entrada
    private func endereco(_ id: String) -> URL? {
        EnderecoDeTarefaDoWidget.criar(id, esquema: Identidade.esquemaDeLinks)
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let resumo = entrada.resumo {
                Text("Hoje").font(.headline)
                Text("\(resumo.abertas) abertas · \(resumo.concluidas) concluídas").font(.subheadline)
                if resumo.semInternet {
                    Text("Sem internet").font(.caption)
                } else if let proximo = resumo.proximo {
                    Text(proximo.titulo.map { "\($0) · \(proximo.horario)" } ?? "Próximo compromisso · \(proximo.horario)")
                        .font(.caption).lineLimit(1)
                    if let copiado = proximo.copiado { Text("Cópia: \(copiado)").font(.caption2) }
                }
                ForEach(resumo.tarefas.prefix(familia == .systemSmall ? 1 : 3), id: \.id) { tarefa in
                    if familia == .systemSmall {
                        Text(tarefa.titulo).lineLimit(1).font(.caption)
                    } else if let url = endereco(tarefa.id) {
                        Link(tarefa.titulo, destination: url).lineLimit(1).font(.caption)
                    }
                }
                Spacer(minLength: 0)
                HStack(spacing: 3) {
                    Text("Atualizado:")
                    Text(resumo.atualizado, style: .date)
                    Text(resumo.atualizado, style: .time)
                }.font(.caption2).foregroundStyle(.secondary)
            } else {
                Text("Entre no aplicativo para ver seu dia.").font(.headline)
            }
        }
        .privacySensitive()
        .padding(12)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .widgetURL(entrada.resumo?.tarefas.first.flatMap { endereco($0.id) } ?? URL(string: "\(Identidade.esquemaDeLinks)://entrar"))
    }
}

@main
struct WidgetDaCopia: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "resumo-do-dia", provider: Provedor()) { entrada in
            if #available(macOS 14.0, *) {
                Visao(entrada: entrada).containerBackground(.background, for: .widget)
            } else {
                Visao(entrada: entrada)
            }
        }
            .configurationDisplayName("Seu dia")
            .description("Tarefas e próximo compromisso da cópia deste Mac.")
            .supportedFamilies([.systemSmall, .systemMedium])
    }
}
