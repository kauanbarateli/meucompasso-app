import Foundation

extension CopiaPorTitular {
    /// A entrega ao exportador tem só a última cópia conferida. O arquivo da fila pode estar
    /// ilegível, e os dados técnicos do transporte e do Chaveiro ficam fora.
    public func exportar() throws -> Data {
        guard let geracao = try abrir() else { throw FalhaDaCopia.recargaIncompleta }
        if let motor = try? ArmazemDoMotor(geracao: geracao, criar: false),
           let leitura = try motor.leituraExportavel() {
            return try exportar(hora: leitura.hora, tarefas: leitura.tarefas)
        }
        let leitura = try ArmazemDaCopia(banco: geracao.abrirCopia()).ler()
        guard leitura.conferida, let hora = leitura.estado.ultimaAtualizacao else {
            throw FalhaDaCopia.recargaIncompleta
        }
        let tarefas = leitura.tarefas.compactMap { registro in
            registro.fields.map { TarefaExportada(id: registro.entity_id, version: registro.version, campos: $0) }
        }
        return try exportar(hora: hora, tarefas: tarefas)
    }

    private func exportar(hora: String, tarefas: [TarefaExportada]) throws -> Data {
        let pacote = ExportacaoDeTarefasDaCopia(last_updated_at: hora, tasks: tarefas, pending_count: pendenciasGuardadas())
        let gravador = JSONEncoder()
        gravador.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        return try gravador.encode(pacote)
    }
}

private struct ExportacaoDeTarefasDaCopia: Encodable {
    let last_updated_at: String
    let tasks: [TarefaExportada]
    let pending_count: Int?

    func encode(to encoder: any Encoder) throws {
        var campos = encoder.container(keyedBy: Campo.self)
        try campos.encode(last_updated_at, forKey: .last_updated_at)
        try campos.encode(tasks, forKey: .tasks)
        try campos.encode(pending_count, forKey: .pending_count)
    }

    private enum Campo: String, CodingKey { case last_updated_at, tasks, pending_count }
}

struct TarefaExportada: Encodable, Sendable {
    let id: String
    let version: Int
    let campos: TarefaEmCopia
    var incluirPosicao = false

    func encode(to encoder: any Encoder) throws {
        var registro = encoder.container(keyedBy: Campo.self)
        try registro.encode(id, forKey: .id)
        try registro.encode(version, forKey: .version)
        try registro.encode(campos.title, forKey: .title)
        try registro.encode(campos.description, forKey: .description)
        try registro.encode(campos.due_on, forKey: .due_on)
        try registro.encode(campos.due_time, forKey: .due_time)
        try registro.encodeIfPresent(campos.priority, forKey: .priority)
        if incluirPosicao { try registro.encodeIfPresent(campos.position, forKey: .position) }
        try registro.encode(campos.status, forKey: .status)
        try registro.encode(campos.completed_at, forKey: .completed_at)
    }

    private enum Campo: String, CodingKey {
        case id, version, title, description, due_on, due_time, priority, position, status, completed_at
    }
}
