import Foundation

/// Exclusivamente o que o widget pode mostrar; nunca recebe o banco ou a fila.
public struct ResumoWidget: Codable, Equatable, Sendable {
    public struct Tarefa: Codable, Equatable, Sendable {
        public let id: String
        public let titulo: String
        public init(id: String, titulo: String) { self.id = id; self.titulo = titulo }
    }
    public struct Compromisso: Codable, Equatable, Sendable {
        public let horario: String
        public let titulo: String?
        public let copiado: String?
        public init(horario: String, titulo: String?, copiado: String? = nil) {
            (self.horario, self.titulo, self.copiado) = (horario, titulo, copiado)
        }
        private enum CodingKeys: String, CodingKey { case horario = "start", titulo = "title", copiado = "copied" }
        public init(from decoder: Decoder) throws {
            let campos = try decoder.container(keyedBy: CodingKeys.self)
            horario = try campos.decode(String.self, forKey: .horario)
            guard campos.contains(.titulo) else {
                throw DecodingError.keyNotFound(CodingKeys.titulo, .init(codingPath: campos.codingPath, debugDescription: "Título ausente"))
            }
            titulo = try campos.decodeIfPresent(String.self, forKey: .titulo)
            if campos.contains(.copiado) { copiado = try campos.decode(String.self, forKey: .copiado) }
            else { copiado = nil }
        }
        public func encode(to encoder: Encoder) throws {
            var campos = encoder.container(keyedBy: CodingKeys.self)
            try campos.encode(horario, forKey: .horario)
            if let titulo { try campos.encode(titulo, forKey: .titulo) } else { try campos.encodeNil(forKey: .titulo) }
            try campos.encodeIfPresent(copiado, forKey: .copiado)
        }
    }
    public let version: Int
    public let titular: String
    public let atualizado: Date
    public let validoAte: Date
    public let abertas: Int
    public let concluidas: Int
    public let tarefas: [Tarefa]
    public let proximo: Compromisso?
    public let semInternet: Bool

    private enum CodingKeys: String, CodingKey {
        case version, titular, atualizado, validoAte, abertas, concluidas, tarefas, next
    }

    public init(from decoder: Decoder) throws {
        let campos = try decoder.container(keyedBy: CodingKeys.self)
        version = try campos.decode(Int.self, forKey: .version)
        titular = try campos.decode(String.self, forKey: .titular)
        atualizado = try campos.decode(Date.self, forKey: .atualizado)
        validoAte = try campos.decode(Date.self, forKey: .validoAte)
        abertas = try campos.decode(Int.self, forKey: .abertas)
        concluidas = try campos.decode(Int.self, forKey: .concluidas)
        tarefas = try campos.decode([Tarefa].self, forKey: .tarefas)
        if try campos.decodeNil(forKey: .next) {
            proximo = nil
            semInternet = false
        } else if let texto = try? campos.decode(String.self, forKey: .next) {
            guard texto == "sem_internet" else {
                throw DecodingError.dataCorruptedError(forKey: .next, in: campos, debugDescription: "Estado desconhecido")
            }
            proximo = nil
            semInternet = true
        } else {
            proximo = try campos.decode(Compromisso.self, forKey: .next)
            semInternet = false
        }
    }

    public func encode(to encoder: Encoder) throws {
        var campos = encoder.container(keyedBy: CodingKeys.self)
        try campos.encode(version, forKey: .version)
        try campos.encode(titular, forKey: .titular)
        try campos.encode(atualizado, forKey: .atualizado)
        try campos.encode(validoAte, forKey: .validoAte)
        try campos.encode(abertas, forKey: .abertas)
        try campos.encode(concluidas, forKey: .concluidas)
        try campos.encode(tarefas, forKey: .tarefas)
        if semInternet { try campos.encode("sem_internet", forKey: .next) }
        else if let proximo { try campos.encode(proximo, forKey: .next) }
        else { try campos.encodeNil(forKey: .next) }
    }

    public init(titular: String, atualizado: Date, validoAte: Date, abertas: Int, concluidas: Int,
                tarefas: [Tarefa], proximo: Compromisso?, semInternet: Bool = false) {
        self.version = 1
        self.titular = titular
        self.atualizado = atualizado
        self.validoAte = validoAte
        self.abertas = abertas
        self.concluidas = concluidas
        self.tarefas = tarefas
        self.proximo = proximo
        self.semInternet = semInternet
    }
}

/// A pasta é injetada: sem grupo configurado não existe armazenamento compartilhado.
public struct ArquivoDoWidget {
    private struct Marca: Codable, Equatable { let titular: String; let geracao: UUID }
    private struct Envelope: Codable { let marca: Marca; let resumo: ResumoWidget }
    private let pasta: URL?
    private var resumo: URL? { pasta?.appendingPathComponent("resumo.json") }
    private var marca: URL? { pasta?.appendingPathComponent("conta.json") }

    public init(pasta: URL?) { self.pasta = pasta }

    public func limpar() throws {
        // A marca é retirada primeiro: uma leitura concorrente não pode aceitar o resumo anterior.
        for url in [marca, resumo].compactMap({ $0 }) {
            do { try FileManager.default.removeItem(at: url) }
            catch let erro as CocoaError where erro.code == .fileNoSuchFile { }
        }
    }

    public func publicar(_ valor: ResumoWidget, mostrarTitulos: Bool) throws {
        guard let pasta, let resumo, let marca else { return }
        guard Self.valido(valor) else { try limpar(); return }
        try FileManager.default.createDirectory(at: pasta, withIntermediateDirectories: true)
        try limpar()
        let publico = ResumoWidget(titular: valor.titular, atualizado: valor.atualizado,
            validoAte: valor.validoAte, abertas: valor.abertas, concluidas: valor.concluidas,
            tarefas: mostrarTitulos ? Array(valor.tarefas.prefix(8)) : [],
            proximo: valor.proximo.map { .init(horario: $0.horario, titulo: mostrarTitulos ? $0.titulo : nil, copiado: $0.copiado) }, semInternet: valor.semInternet)
        let atual = Marca(titular: valor.titular, geracao: UUID())
        let codificador = JSONEncoder()
        codificador.outputFormatting = [.sortedKeys]
        try codificador.encode(Envelope(marca: atual, resumo: publico)).write(to: resumo, options: .atomic)
        try codificador.encode(atual).write(to: marca, options: .atomic)
    }

    public func ler(agora: Date, titular: String? = nil) -> ResumoWidget? {
        guard let resumo, let marca,
              let primeira = try? Data(contentsOf: marca), primeira.count < 1024,
              let dados = try? Data(contentsOf: resumo), dados.count < 65_536,
              let ultima = try? Data(contentsOf: marca), primeira == ultima,
              let atual = try? JSONDecoder().decode(Marca.self, from: primeira),
              let envelope = try? JSONDecoder().decode(Envelope.self, from: dados),
              atual == envelope.marca, atual.titular == envelope.resumo.titular,
              titular == nil || titular == atual.titular, Self.valido(envelope.resumo),
              envelope.resumo.atualizado <= agora, agora < envelope.resumo.validoAte else { return nil }
        return envelope.resumo
    }

    public func permiteAbrir(_ id: String, titular: String, agora: Date) -> Bool {
        ler(agora: agora, titular: titular)?.tarefas.contains(where: { $0.id == id }) == true
    }

    /// O texto inteiro, pelo motor do sistema: o de `range(of:)` interrompe o processo no macOS 15
    /// em alguns formatos.
    private static func casa(_ texto: String, _ expressao: String) -> Bool {
        let regra = try? NSRegularExpression(pattern: "\\A(?:\(expressao))\\z")
        return regra?.firstMatch(in: texto, range: NSRange(location: 0, length: texto.utf16.count)) != nil
    }

    private static func valido(_ valor: ResumoWidget) -> Bool {
        guard valor.version == 1, !(valor.semInternet && valor.proximo != nil), !valor.titular.isEmpty, valor.titular.utf8.count <= 64,
              casa(valor.titular, "[A-Za-z0-9_-]+"),
              valor.validoAte > valor.atualizado, (0...1_000_000).contains(valor.abertas),
              (0...1_000_000).contains(valor.concluidas), valor.tarefas.count <= 8,
              valor.tarefas.allSatisfy({ UUID(uuidString: $0.id) != nil && $0.titulo.count <= 200 })
        else { return false }
        if let proximo = valor.proximo {
            guard casa(proximo.horario, "([01][0-9]|2[0-3]):[0-5][0-9]"),
                  proximo.titulo.map({ $0.count <= 200 }) ?? true,
                  proximo.copiado.map({ casa($0, "((0[1-9]|[12][0-9]|3[01])/(0[1-9]|1[0-2]) )?([01][0-9]|2[0-3]):[0-5][0-9]") }) ?? true else { return false }
        }
        return true
    }
}

/// Um link não carrega conta, título nem outro conteúdo. A autorização é conferida ao abrir.
public enum EnderecoDeTarefaDoWidget {
    public static func ler(_ url: URL, esquema: String) -> String? {
        guard url.scheme == esquema, url.host == "tarefa", url.user == nil, url.password == nil,
              url.port == nil, url.query == nil, url.fragment == nil,
              url.path.hasPrefix("/"), let id = UUID(uuidString: String(url.path.dropFirst())) else { return nil }
        return id.uuidString.lowercased()
    }
    public static func criar(_ id: String, esquema: String) -> URL? {
        guard let uuid = UUID(uuidString: id) else { return nil }
        return URL(string: "\(esquema)://tarefa/\(uuid.uuidString.lowercased())")
    }
}

/// Um clique pendente só pode sobreviver à primeira abertura da mesma conta.
public struct PedidoDeAberturaDoWidget: Sendable {
    public let tarefa: String
    public let titular: String
    private var aguardaPrimeiraConta: Bool
    public init(tarefa: String, titular: String, aguardaPrimeiraConta: Bool) {
        (self.tarefa, self.titular, self.aguardaPrimeiraConta) = (tarefa, titular, aguardaPrimeiraConta)
    }
    public mutating func manterAposBloqueio(conta: String?) -> Bool {
        guard aguardaPrimeiraConta, conta == titular else { return false }
        aguardaPrimeiraConta = false
        return true
    }
}
