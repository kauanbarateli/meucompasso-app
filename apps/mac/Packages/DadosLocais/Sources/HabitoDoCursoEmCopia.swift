import Foundation

/// Em que hábito o estudo de um curso conta (ADR 0133). Sem hábito, a ligação está desligada.
public struct HabitoDoCursoEmCopia: Codable, Sendable {
    public let habit_id: String?

    var valido: Bool { habit_id.map { UUID(uuidString: $0) != nil } ?? true }
}
