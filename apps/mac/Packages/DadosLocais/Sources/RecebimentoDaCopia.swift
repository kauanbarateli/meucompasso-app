import Foundation
import ShellKit

public struct PedidoDeCopia: Encodable, Sendable {
    public let contract = "sync/v1"
    public let request_id: String
    public let cursor: String?
    /// A conta esperada pela cópia. Cada credencial da rede prova sua própria conta.
    public let titular: String

    public init(cursor: String?, titular: String, requestId: String = UUID().uuidString.lowercased()) {
        self.request_id = requestId
        self.cursor = cursor
        self.titular = titular
    }

    public func encode(to encoder: any Encoder) throws {
        var campos = encoder.container(keyedBy: Campo.self)
        try campos.encode(contract, forKey: .contract)
        try campos.encode(request_id, forKey: .request_id)
        try campos.encode(cursor, forKey: .cursor)
        try campos.encode(MudancaDaCopia.tiposConhecidos, forKey: .types)
    }

    private enum Campo: String, CodingKey { case contract, request_id, cursor, types }
}

public enum RespostaDaCopia: Sendable {
    // Esses resultados dizem respeito à conexão ou à versão do app e valem antes de haver conta.
    static let falhasSemTitular: Set<String> = [
        "sem_internet", "sem_resposta", "indisponivel", "app_desatualizado", "muitas_tentativas",
    ]

    case pagina(PaginaDaCopia)
    case cursorVencido(epoca: String)
    case falha(codigo: String)
}

/// A conta da credencial, confirmada quando a resposta chegou. Nula se o acesso mudou.
public struct RecebimentoDaConta: Sendable {
    public let titular: String?
    public let resposta: RespostaDaCopia

    public init(titular: String?, resposta: RespostaDaCopia) {
        self.titular = titular
        self.resposta = resposta
    }
}

/// Preserva a prioridade quando o serviço a fornece, sem interpretar nem ordenar por ela.
public enum PrioridadeEmCopia: Codable, Sendable {
    case numero(Int)
    case texto(String)

    public init(from decoder: any Decoder) throws {
        let valor = try decoder.singleValueContainer()
        if let numero = try? valor.decode(Int.self) { self = .numero(numero) }
        else { self = .texto(try valor.decode(String.self)) }
    }

    public func encode(to encoder: any Encoder) throws {
        var valor = encoder.singleValueContainer()
        switch self {
        case .numero(let numero): try valor.encode(numero)
        case .texto(let texto): try valor.encode(texto)
        }
    }
}

public struct TarefaEmCopia: Codable, Sendable {
    static let situacoesConhecidas = ["open", "in_progress", "paused", "done", "cancelled"]
    public let title: String
    public let description: String
    public let due_on: String?
    public let due_time: String?
    public let priority: PrioridadeEmCopia?
    public let position: String?
    public let status: String
    public let completed_at: String?

    var situacaoConhecida: Bool { Self.situacoesConhecidas.contains(status) }

    private enum Campo: String, CodingKey {
        case title, description, due_on, due_time, priority, position, status, completed_at
    }

    /// Prazo e conclusão ausentes são campos explícitos do registro que vai ao motor.
    public func encode(to encoder: any Encoder) throws {
        var campos = encoder.container(keyedBy: Campo.self)
        try campos.encode(title, forKey: .title)
        try campos.encode(description, forKey: .description)
        try campos.encode(due_on, forKey: .due_on)
        try campos.encode(due_time, forKey: .due_time)
        try campos.encodeIfPresent(priority, forKey: .priority)
        try campos.encodeIfPresent(position, forKey: .position)
        try campos.encode(status, forKey: .status)
        try campos.encode(completed_at, forKey: .completed_at)
    }
}

public struct PerfisDoPainelEmCopia: Codable, Sendable {
    public let state: String

    private struct Bloco: Decodable {
        let id: String
        let visible: Bool
        let size: String
        var valido: Bool { !id.isEmpty && id.count <= 100 && ["larga", "estreita"].contains(size) }
    }
    private struct Perfil: Decodable {
        let id: String
        let name: String
        let blocks: [Bloco]
        let defaults: [Bloco]
        var valido: Bool {
            UUID(uuidString: id) != nil && !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
            name.count <= 80 && [blocks, defaults].allSatisfy { lista in
                lista.count <= 200 && lista.allSatisfy(\.valido) && Set(lista.map(\.id)).count == lista.count
            }
        }
    }
    private struct Estado: Decodable { let selected: String; let profiles: [Perfil] }

    var valido: Bool {
        guard state.utf8.count <= 400_000, let dados = state.data(using: .utf8),
              let estado = try? JSONDecoder().decode(Estado.self, from: dados),
              !estado.profiles.isEmpty, estado.profiles.count <= 50,
              estado.profiles.allSatisfy(\.valido)
        else { return false }
        let ids = estado.profiles.map(\.id)
        return Set(ids).count == ids.count && ids.contains(estado.selected)
    }
}

public struct CursoEmCopia: Codable, Sendable {
    public let state: String
    public let deleted: Bool
    private struct Aula: Decodable { let id: String; let name: String; let minutes: Int; let completed: Bool }
    private struct Materia: Decodable {
        let id: String; let name: String; let subject: String; let status: String; let icon: String
        let exam_name: String?; let exam_on: String?; let lessons: [Aula]
    }
    private struct Estado: Decodable { let name: String; let project_id: String?; let notebook_id: String?; let subjects: [Materia] }
    var valido: Bool {
        guard state.utf8.count <= 400_000, let dados = state.data(using: .utf8),
              let curso = try? JSONDecoder().decode(Estado.self, from: dados),
              !curso.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              curso.name.count <= 200, curso.subjects.count <= 200,
              curso.project_id.map({ UUID(uuidString: $0) != nil }) ?? true,
              curso.notebook_id.map({ UUID(uuidString: $0) != nil }) ?? true
        else { return false }
        var ids = Set<String>()
        for materia in curso.subjects {
            guard UUID(uuidString: materia.id) != nil, ids.insert(materia.id).inserted,
                  !materia.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  materia.name.count <= 200, materia.subject.count <= 500,
                  ["a_comecar", "em_andamento", "concluida"].contains(materia.status),
                  ["book", "type", "palette", "panels", "graduation"].contains(materia.icon),
                  materia.lessons.count <= 2000 else { return false }
            for aula in materia.lessons {
                guard UUID(uuidString: aula.id) != nil, ids.insert(aula.id).inserted,
                      !aula.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                      aula.name.count <= 200, (1...1440).contains(aula.minutes) else { return false }
            }
        }
        return true
    }
}

public struct PreferenciaDeEstudosEmCopia: Codable, Sendable {
    public let selected: String?
    var valido: Bool { selected.map { UUID(uuidString: $0) != nil } ?? true }
    private enum Campo: String, CodingKey { case selected }
    public func encode(to encoder: any Encoder) throws {
        var campos = encoder.container(keyedBy: Campo.self)
        try campos.encode(selected, forKey: .selected)
    }
}

/// A preferência do menu na cópia (ADR 0142). Quem nunca escolheu não tem registro.
public struct PreferenciaDoMenuEmCopia: Codable, Sendable {
    public let format: String
    public let menu_shortcuts: [String]
    public let collapsed_groups: [String]
    public let summaries: Bool
    // As mesmas listas fechadas de `modules/conta/dominio.ts`.
    private static let formatos: Set<String> = ["indice", "capsula", "veleiro", "borda"]
    private static let destinos: Set<String> = [
        "painel", "tarefas", "agenda", "habitos", "projetos", "notas", "drive", "reunioes",
        "biblioteca", "estudos", "financas", "cofre", "capturas", "ajustes",
    ]
    private static let grupos: Set<String> = ["meu_dia", "trabalho", "pessoal"]
    var valido: Bool {
        Self.formatos.contains(format)
            && menu_shortcuts.count <= 5 && Set(menu_shortcuts).count == menu_shortcuts.count
            && Set(menu_shortcuts).isSubset(of: Self.destinos)
            && Set(collapsed_groups).count == collapsed_groups.count
            && Set(collapsed_groups).isSubset(of: Self.grupos)
    }
}

/// O personagem de Hábitos na cópia (ADR 0144). Quem nunca salvou não tem registro.
public struct PersonagemDeHabitosEmCopia: Codable, Sendable {
    public let haircut: String
    public let hair_color: String
    public let glasses: String
    public let tone: String
    public let shirt: String
    public let visible: Bool
    // As mesmas listas fechadas de `modules/habitos/dominio.ts`.
    private static let cortes: Set<String> = ["ondas", "cachos", "curto", "longo"]
    private static let coresDeCabelo: Set<String> = ["preto", "castanho", "ruivo", "prata"]
    private static let oculos: Set<String> = ["sem", "redondos", "retos"]
    private static let tons: Set<String> = ["tom_1", "tom_2", "tom_3", "tom_4"]
    private static let camisetas: Set<String> = ["preta", "anil", "terracota", "verde"]
    var valido: Bool {
        Self.cortes.contains(haircut) && Self.coresDeCabelo.contains(hair_color)
            && Self.oculos.contains(glasses) && Self.tons.contains(tone)
            && Self.camisetas.contains(shirt)
    }
}

enum CenasDeCapa {
    static let todas = ["farol", "dunas", "aurora", "trem", "garca", "baloes", "casario", "baleia"]
}

/// A imagem do topo do Painel na cópia (ADR 0143). A escolha é nula em quem nunca escolheu.
public struct CapaDoPainelEmCopia: Codable, Sendable {
    public let choice: String?
    public let scene: String?
    public let photo_id: String?
    public let focus_x: Int
    public let focus_y: Int
    // A mesma lista fechada de `modules/conta/dominio.ts`.
    private static let escolhas: Set<String> = ["gravura_1", "gravura_2", "sem_imagem", "foto_propria"]
    var valido: Bool {
        (choice.map(Self.escolhas.contains) ?? true)
            && (scene.map { choice == "gravura_1" && CenasDeCapa.todas.contains($0) } ?? true)
            && (photo_id.map { UUID(uuidString: $0) != nil } ?? true)
            && (0...10000).contains(focus_x) && (0...10000).contains(focus_y)
    }
    private enum Campo: String, CodingKey { case choice, photo_id, focus_x, focus_y }
    public func encode(to encoder: any Encoder) throws {
        var campos = encoder.container(keyedBy: Campo.self)
        // O motor compara o código efetivo com o que a tela viu, inclusive sem internet.
        try campos.encode(scene ?? choice, forKey: .choice)
        try campos.encode(photo_id, forKey: .photo_id)
        try campos.encode(focus_x, forKey: .focus_x)
        try campos.encode(focus_y, forKey: .focus_y)
    }
}

public struct PlanoDeEstudosEmCopia: Codable, Sendable {
    public let state: String
    public let deleted: Bool
    private struct Sessao: Decodable {
        let id: String; let date: String; let start: Int; let minutes: Int; let kind: String
        let lesson_id: String?; let part: Int; let parts: Int; let fixed: Bool
    }
    private struct Estado: Decodable {
        let course_id: String; let subject_id: String; let exam_on: String; let minutes_per_day: Int
        let weekdays: [Int]; let from: Int; let to: Int; let removed: [String]; let sessions: [Sessao]
    }
    var valido: Bool {
        guard state.utf8.count <= 1_000_000, let dados = state.data(using: .utf8),
              let plano = try? JSONDecoder().decode(Estado.self, from: dados),
              UUID(uuidString: plano.course_id) != nil, UUID(uuidString: plano.subject_id) != nil,
              plano.weekdays.allSatisfy((0...6).contains), plano.sessions.count <= 3000
        else { return false }
        return plano.sessions.allSatisfy { sessao in
            UUID(uuidString: sessao.id) != nil && (0...1440).contains(sessao.start)
                && (1...1440).contains(sessao.minutes)
                && ["aula", "revisao_fim", "revisao_vespera"].contains(sessao.kind)
        }
    }
}

public struct SessaoDeEstudoEmCopia: Codable, Sendable {
    public let state: String
    private struct Estado: Decodable {
        let course_id: String; let subject_id: String; let lesson_id: String?
        let plan_id: String?; let planned_id: String?; let day: String; let status: String
        let accumulated_ms: Int; let started_at: String?; let minutes: Int?; let note: String
    }
    var valido: Bool {
        guard state.utf8.count <= 120_000, let dados = state.data(using: .utf8),
              let sessao = try? JSONDecoder().decode(Estado.self, from: dados),
              UUID(uuidString: sessao.course_id) != nil, UUID(uuidString: sessao.subject_id) != nil,
              sessao.lesson_id.map({ UUID(uuidString: $0) != nil }) ?? true,
              sessao.plan_id.map({ UUID(uuidString: $0) != nil }) ?? true,
              sessao.planned_id.map({ UUID(uuidString: $0) != nil }) ?? true,
              (sessao.plan_id == nil) == (sessao.planned_id == nil),
              Expressao.casa(sessao.day, #"\A\d{4}-\d{2}-\d{2}\z"#),
              ["andando", "pausada", "concluida", "desfeita"].contains(sessao.status),
              sessao.accumulated_ms >= 0, sessao.note.count <= 10_000,
              sessao.minutes.map({ (0...10_000_000).contains($0) }) ?? true,
              (sessao.status == "andando") == (sessao.started_at != nil)
        else { return false }
        return (["concluida", "desfeita"].contains(sessao.status)) == (sessao.minutes != nil)
    }
}

public struct OnboardingEmCopia: Codable, Sendable {
    public let current_step: String
    public let completed_steps: [String]
    public let skipped_steps: [String]
    public let finished: Bool
    public let resume_seen: Bool
    public let finished_at: String?
    var valido: Bool {
        let etapas = Set(["boas_vindas", "perfil", "painel", "cofre", "contas", "revisao"])
        return etapas.contains(current_step) && Set(completed_steps).isSubset(of: etapas)
            && Set(skipped_steps).isSubset(of: etapas) && Set(completed_steps).count == completed_steps.count
            && Set(skipped_steps).count == skipped_steps.count && Set(completed_steps).isDisjoint(with: skipped_steps)
            && finished == (finished_at != nil)
    }
    enum CodingKeys: String, CodingKey { case current_step, completed_steps, skipped_steps, finished, finished_at, resume_seen }
    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(current_step, forKey: .current_step); try c.encode(completed_steps, forKey: .completed_steps)
        try c.encode(skipped_steps, forKey: .skipped_steps); try c.encode(finished, forKey: .finished)
        try c.encode(finished_at, forKey: .finished_at); try c.encode(resume_seen, forKey: .resume_seen)
    }
}
public struct PerfilDaContaEmCopia: Codable, Sendable {
    public struct Link: Codable, Sendable {
        let type: String; let url: String?
        enum CodingKeys: String, CodingKey { case type, url }
        public func encode(to encoder: any Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(type, forKey: .type); try c.encode(url, forKey: .url)
        }
    }
    public let name: String
    public let preferred_name: String?
    public let email: String?
    public let fuso: String
    public let photo_id: String?
    public let links: [Link]
    var valido: Bool { !name.isEmpty && name.count <= 100 && (preferred_name.map { !$0.isEmpty && $0.count <= 100 } ?? true)
        && !fuso.isEmpty && links.count == 3 && (photo_id.map { UUID(uuidString: $0) != nil } ?? true) }
    enum CodingKeys: String, CodingKey { case name, preferred_name, email, fuso, photo_id, links }
    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(name, forKey: .name); try c.encode(preferred_name, forKey: .preferred_name)
        try c.encode(email, forKey: .email); try c.encode(fuso, forKey: .fuso)
        try c.encode(photo_id, forKey: .photo_id); try c.encode(links, forKey: .links)
    }
}

public struct MudancaDaCopia: Codable, Sendable {
    public let type: String
    public let entity_id: String
    public let version: Int
    public let operation: String
    /// Os campos de uma tarefa. Os dos outros tipos vêm no campo com o nome do tipo, e viajam
    /// como `fields`.
    public let fields: TarefaEmCopia?
    public let curso: CursoEmCopia?
    public let habito: HabitoEmCopia?
    public let caderno: CadernoEmCopia?
    public let nota: NotaEmCopia?
    public let perfisDoPainel: PerfisDoPainelEmCopia?
    public let onboarding: OnboardingEmCopia?
    public let perfilDaConta: PerfilDaContaEmCopia?
    public let preferenciaDeEstudos: PreferenciaDeEstudosEmCopia?
    public let preferenciaDoMenu: PreferenciaDoMenuEmCopia?
    public let personagemDeHabitos: PersonagemDeHabitosEmCopia?
    public let capaDoPainel: CapaDoPainelEmCopia?
    public let versaoDeNota: VersaoEmCopia?
    public let agenda: AgendaEmCopia?
    public let projeto: ProjetoEmCopia?
    public let vinculoDaTarefa: VinculoDaTarefaEmCopia?
    public let vinculoDeProjeto: VinculoEmCopia?
    public let planoDeEstudos: PlanoDeEstudosEmCopia?
    public let sessaoDeEstudo: SessaoDeEstudoEmCopia?
    public let habitoDoCurso: HabitoDoCursoEmCopia?

    private enum Campo: String, CodingKey { case type, entity_id, version, operation, fields }

    public init(from decoder: any Decoder) throws {
        let campos = try decoder.container(keyedBy: Campo.self)
        type = try campos.decode(String.self, forKey: .type)
        entity_id = try campos.decode(String.self, forKey: .entity_id)
        version = try campos.decode(Int.self, forKey: .version)
        operation = try campos.decode(String.self, forKey: .operation)
        fields = type == "tarefa" ? try campos.decodeIfPresent(TarefaEmCopia.self, forKey: .fields) : nil
        curso = type == "curso" ? try campos.decodeIfPresent(CursoEmCopia.self, forKey: .fields) : nil
        habito = type == "habito" ? try campos.decodeIfPresent(HabitoEmCopia.self, forKey: .fields) : nil
        caderno = type == "caderno" ? try campos.decodeIfPresent(CadernoEmCopia.self, forKey: .fields) : nil
        nota = type == "nota" ? try campos.decodeIfPresent(NotaEmCopia.self, forKey: .fields) : nil
        preferenciaDeEstudos = type == "preferencia_estudos" ? try campos.decodeIfPresent(PreferenciaDeEstudosEmCopia.self, forKey: .fields) : nil
        preferenciaDoMenu = type == "preferencia_do_menu"
            ? try campos.decodeIfPresent(PreferenciaDoMenuEmCopia.self, forKey: .fields) : nil
        personagemDeHabitos = type == "personagem_de_habitos"
            ? try campos.decodeIfPresent(PersonagemDeHabitosEmCopia.self, forKey: .fields) : nil
        capaDoPainel = type == "capaDoPainel"
            ? try campos.decodeIfPresent(CapaDoPainelEmCopia.self, forKey: .fields) : nil
        onboarding = type == "onboarding_conta" ? try campos.decodeIfPresent(OnboardingEmCopia.self, forKey: .fields) : nil
        perfilDaConta = type == "perfilDaConta" ? try campos.decodeIfPresent(PerfilDaContaEmCopia.self, forKey: .fields) : nil
        perfisDoPainel = type == "perfis_painel" ? try campos.decodeIfPresent(PerfisDoPainelEmCopia.self, forKey: .fields) : nil
        versaoDeNota = type == "versao_de_nota"
            ? try campos.decodeIfPresent(VersaoEmCopia.self, forKey: .fields) : nil
        agenda = AgendaEmCopia.tipos.contains(type)
            ? try campos.decodeIfPresent(AgendaEmCopia.self, forKey: .fields) : nil
        projeto = type == "projeto" ? try campos.decodeIfPresent(ProjetoEmCopia.self, forKey: .fields) : nil
        vinculoDaTarefa = type == "projeto_da_tarefa"
            ? try campos.decodeIfPresent(VinculoDaTarefaEmCopia.self, forKey: .fields) : nil
        vinculoDeProjeto = type == "vinculo_de_projeto"
            ? try campos.decodeIfPresent(VinculoEmCopia.self, forKey: .fields) : nil
        planoDeEstudos = type == "plano_de_estudos"
            ? try campos.decodeIfPresent(PlanoDeEstudosEmCopia.self, forKey: .fields) : nil
        sessaoDeEstudo = type == "sessao_de_estudo"
            ? try campos.decodeIfPresent(SessaoDeEstudoEmCopia.self, forKey: .fields) : nil
        habitoDoCurso = type == "habito_do_curso"
            ? try campos.decodeIfPresent(HabitoDoCursoEmCopia.self, forKey: .fields) : nil
    }

    public func encode(to encoder: any Encoder) throws {
        var campos = encoder.container(keyedBy: Campo.self)
        try campos.encode(type, forKey: .type)
        try campos.encode(entity_id, forKey: .entity_id)
        try campos.encode(version, forKey: .version)
        try campos.encode(operation, forKey: .operation)
        try campos.encodeIfPresent(fields, forKey: .fields)
        try campos.encodeIfPresent(curso, forKey: .fields)
        try campos.encodeIfPresent(habito, forKey: .fields)
        try campos.encodeIfPresent(caderno, forKey: .fields)
        try campos.encodeIfPresent(nota, forKey: .fields)
        try campos.encodeIfPresent(perfisDoPainel, forKey: .fields)
        try campos.encodeIfPresent(onboarding, forKey: .fields)
        try campos.encodeIfPresent(perfilDaConta, forKey: .fields)
        try campos.encodeIfPresent(preferenciaDeEstudos, forKey: .fields)
        try campos.encodeIfPresent(preferenciaDoMenu, forKey: .fields)
        try campos.encodeIfPresent(personagemDeHabitos, forKey: .fields)
        try campos.encodeIfPresent(capaDoPainel, forKey: .fields)
        try campos.encodeIfPresent(versaoDeNota, forKey: .fields)
        try campos.encodeIfPresent(agenda, forKey: .fields)
        try campos.encodeIfPresent(projeto, forKey: .fields)
        try campos.encodeIfPresent(vinculoDaTarefa, forKey: .fields)
        try campos.encodeIfPresent(vinculoDeProjeto, forKey: .fields)
        try campos.encodeIfPresent(planoDeEstudos, forKey: .fields)
        try campos.encodeIfPresent(sessaoDeEstudo, forKey: .fields)
        try campos.encodeIfPresent(habitoDoCurso, forKey: .fields)
    }

    // Só se anuncia um tipo quando o formato dele está instalado aqui.
    private static let formatos: [String: @Sendable (MudancaDaCopia) -> Bool] = [
        "caderno": { $0.caderno?.valido == true },
        "capaDoPainel": { $0.capaDoPainel?.valido == true },
        "curso": { $0.curso?.valido == true },
        "evento": { $0.agenda?.valido("evento") == true },
        "evento_google": { $0.agenda?.valido("evento_google") == true },
        "habito": { $0.habito?.valido == true },
        "habito_do_curso": { $0.habitoDoCurso?.valido == true },
        "nota": { $0.nota?.valido == true },
        "projeto": { $0.projeto?.valido == true },
        "projeto_da_tarefa": { $0.vinculoDaTarefa?.valido == true },
        "perfis_painel": { $0.perfisDoPainel?.valido == true },
        "onboarding_conta": { $0.onboarding?.valido == true },
        "perfilDaConta": { $0.perfilDaConta?.valido == true },
        "plano_de_estudos": { $0.planoDeEstudos?.valido == true },
        "sessao_de_estudo": { $0.sessaoDeEstudo?.valido == true },
        "personagem_de_habitos": { $0.personagemDeHabitos?.valido == true },
        "preferencia_do_menu": { $0.preferenciaDoMenu?.valido == true },
        "preferencia_estudos": { $0.preferenciaDeEstudos?.valido == true },
        "preferencia_agenda_google": { $0.agenda?.valido("preferencia_agenda_google") == true },
        "reserva": { $0.agenda?.valido("reserva") == true },
        "tarefa": { $0.fields.map(validarTarefa) ?? false },
        "versao_de_nota": { $0.versaoDeNota?.valido == true },
        "vinculo_de_projeto": { $0.vinculoDeProjeto?.valido == true },
    ]
    static var tiposConhecidos: [String] { formatos.keys.sorted() }

    private static let identificador =
        #"\A[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\z"#

    private static func validarTarefa(_ fields: TarefaEmCopia) -> Bool {
        guard !fields.status.isEmpty, !fields.title.isEmpty, fields.title.unicodeScalars.count <= 200,
              fields.description.unicodeScalars.count <= 10_000
        else { return false }
        if let posicao = fields.position,
           !Expressao.casa(posicao, #"\A[0-9a-f]{32}\z"#) {
            return false
        }
        if let dia = fields.due_on,
           !Expressao.casa(dia, #"\A\d{4}-\d{2}-\d{2}\z"#) {
            return false
        }
        guard let hora = fields.due_time else { return true }
        return fields.due_on != nil && Expressao.casa(hora, #"\A([01]\d|2[0-3]):[0-5]\d\z"#)
    }

    fileprivate var valida: Bool {
        guard let validar = Self.formatos[type], version > 0,
              Expressao.casa(entity_id, Self.identificador)
        else { return false }
        switch operation {
        case "delete":
            return fields == nil && curso == nil && habito == nil && caderno == nil && nota == nil && perfisDoPainel == nil
                && preferenciaDeEstudos == nil && versaoDeNota == nil && agenda == nil && projeto == nil
                && vinculoDaTarefa == nil && vinculoDeProjeto == nil && planoDeEstudos == nil && sessaoDeEstudo == nil
                && habitoDoCurso == nil && onboarding == nil && perfilDaConta == nil && preferenciaDoMenu == nil
                && personagemDeHabitos == nil && capaDoPainel == nil
        case "upsert": return validar(self)
        default: return false
        }
    }
}

public struct PaginaDaCopia: Codable, Sendable {
    public let contract: String
    public let request_id: String
    public let status: String
    public let server_time: String
    public let epoch: String
    public let snapshot: Bool
    public let changes: [MudancaDaCopia]
    public let cursor: String
    public let has_more: Bool

    fileprivate var valida: Bool {
        !cursor.isEmpty && cursor.utf8.count <= 1024 &&
        changes.count <= 500 && changes.allSatisfy(\.valida) &&
        Set(changes.map { "\($0.type):\($0.entity_id)" }).count == changes.count
    }
}

/// O corpo serve à cópia; nenhum campo a mais do serviço sai da rede.
enum LeitorDaCopia {
    static let recusasDoRecebimento = [
        "conta_suspensa": "A sincronização está pausada porque a conta está suspensa.",
        "conta_excluida": "A conta foi excluída.",
        "muitas_tentativas": "Aguarde um instante e tente de novo.",
    ]

    private struct Cabecalho: Codable {
        let contract: String
        let request_id: String
        let status: String
        let server_time: String
        let epoch: String
    }

    static func codificarParaMotor(_ dados: Data, pedido: PedidoDeCopia) -> Data? {
        let gravar = JSONEncoder()
        gravar.outputFormatting = [.withoutEscapingSlashes]
        switch interpretar(dados, pedido: pedido) {
        case .pagina(let pagina): return try? gravar.encode(pagina)
        case .cursorVencido:
            guard let cabecalho = try? JSONDecoder().decode(Cabecalho.self, from: dados) else { return nil }
            return try? gravar.encode(cabecalho)
        case .falha: return nil
        }
    }

    static func interpretar(_ dados: Data, pedido: PedidoDeCopia) -> RespostaDaCopia {
        let leitor = JSONDecoder()
        let hora = ISO8601DateFormatter()
        hora.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard dados.count <= 700 * 1024,
              let cabecalho = try? leitor.decode(Cabecalho.self, from: dados),
              cabecalho.contract == pedido.contract, cabecalho.request_id == pedido.request_id,
              !cabecalho.epoch.isEmpty, cabecalho.epoch.utf8.count <= 128,
              hora.date(from: cabecalho.server_time) != nil
        else { return .falha(codigo: "sem_resposta") }
        if cabecalho.status == "cursor_expired" { return .cursorVencido(epoca: cabecalho.epoch) }
        guard cabecalho.status == "ok", let pagina = try? leitor.decode(PaginaDaCopia.self, from: dados),
              pagina.valida
        else { return .falha(codigo: "sem_resposta") }
        return .pagina(pagina)
    }
}
