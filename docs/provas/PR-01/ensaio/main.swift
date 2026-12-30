import AppKit
import WebKit
import SQLite3
import Darwin
import Security

func etapa(_ nome: String) { fputs("\(nome)\n", stderr); fflush(stderr) }

final class Recursos: NSObject, WKURLSchemeHandler {
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        etapa("esquema pedido")
        if CommandLine.arguments.contains("--ponte") && task.request.url?.path != "/tela" {
            let sub = task.request.url?.path == "/sub"
            let script = sub ? "p.postMessage({caso:'subquadro',operacao:'ler'})" : """
            p.postMessage({caso:'local',operacao:'ler'});
            p.postMessage({caso:'desconhecida',operacao:'desconhecida'});
            p.postMessage({caso:'data',operacao:'ler',carga:new Date()});
            p.postMessage({caso:'nan',operacao:'ler',carga:NaN});
            for (const [caso, tamanho] of [['limite',1048576],['excesso',1048577]]) {
                let m = {caso:caso, operacao:'ler', carga:''};
                m.carga = 'x'.repeat(tamanho - JSON.stringify(m).length);
                p.postMessage(m);
            }
            let quadro=document.createElement('iframe');quadro.src='ensaio://local/sub';document.body.appendChild(quadro);
            """
            let pagina = "<body><script>let p=window.webkit.messageHandlers.ponte; \(script)</script></body>"
            let dados = Data(pagina.utf8)
            task.didReceive(URLResponse(url: task.request.url!, mimeType: "text/html", expectedContentLength: dados.count, textEncodingName: "utf-8"))
            task.didReceive(dados)
            task.didFinish()
            return
        }
        let html = """
        <!doctype html><meta charset="utf-8"><title>Ensaio</title>
        <h1>Tarefas locais</h1><p id="quantidade">Carregando</p><ul id="tarefas"></ul>
        <script>
        window.receber = (dados) => {
          document.getElementById('quantidade').textContent = dados.total + ' tarefas';
          const lista = document.getElementById('tarefas');
          for (const titulo of dados.titulos) { const item = document.createElement('li'); item.textContent = titulo; lista.appendChild(item); }
          requestAnimationFrame(() => requestAnimationFrame(() => window.webkit.messageHandlers.ponte.postMessage({operacao:'pronta', total:dados.total})));
        };
        window.webkit.messageHandlers.ponte.postMessage({operacao:'ler'});
        </script>
        """
        let dados = Data(html.utf8)
        task.didReceive(URLResponse(url: task.request.url!, mimeType: "text/html", expectedContentLength: dados.count, textEncodingName: "utf-8"))
        task.didReceive(dados)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
func autoriza(_ mensagem: WKScriptMessage) -> Bool {
    let origem = mensagem.frameInfo.securityOrigin
    guard mensagem.frameInfo.isMainFrame, origem.protocol == "ensaio", origem.host == "local",
          let corpo = mensagem.body as? [String: Any],
          JSONSerialization.isValidJSONObject(corpo),
          let dados = try? JSONSerialization.data(withJSONObject: corpo), dados.count <= 1_048_576,
          let operacao = corpo["operacao"] as? String else { return false }
    return operacao == "ler" || operacao == "pronta"
}
final class Aplicativo: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate {
    var janela: NSWindow!
    var web: WKWebView!
    var remoto: WKWebView?
    var contagemPonte = 0
    var testeConcluido = false
    func applicationDidFinishLaunching(_ notification: Notification) {
        if CommandLine.arguments.contains("--captura") {
            let modo = CommandLine.arguments.last ?? "solido"
            let moldura = NSRect(x: 0, y: 0, width: 640, height: 400)
            janela = NSWindow(contentRect: moldura, styleMask: [.titled, .closable], backing: .buffered, defer: false)
            janela.title = "Ensaio de materiais"
            let fundo = NSView(frame: moldura)
            fundo.wantsLayer = true
            fundo.layer?.backgroundColor = NSColor(calibratedRed: 0.17, green: 0.22, blue: 0.34, alpha: 1).cgColor
            let faixa = NSView(frame: NSRect(x: 0, y: 140, width: 640, height: 120))
            faixa.wantsLayer = true
            faixa.layer?.backgroundColor = NSColor(calibratedRed: 0.36, green: 0.45, blue: 0.58, alpha: 1).cgColor
            fundo.addSubview(faixa)
            let cartao: NSView
            if modo == "vidro", #available(macOS 26.0, *) {
                let vidro = NSGlassEffectView(frame: NSRect(x: 100, y: 100, width: 440, height: 200))
                vidro.cornerRadius = 24
                let conteudo = NSView(frame: vidro.bounds)
                vidro.contentView = conteudo
                cartao = vidro
                let texto = NSTextField(labelWithString: "Material nativo de vidro")
                texto.frame = NSRect(x: 28, y: 85, width: 380, height: 32)
                texto.font = .systemFont(ofSize: 22, weight: .semibold)
                conteudo.addSubview(texto)
            } else {
                let solido = NSView(frame: NSRect(x: 100, y: 100, width: 440, height: 200))
                solido.wantsLayer = true
                solido.layer?.backgroundColor = NSColor(calibratedWhite: 0.96, alpha: 1).cgColor
                solido.layer?.cornerRadius = 24
                cartao = solido
                let texto = NSTextField(labelWithString: "Alternativa sólida")
                texto.textColor = .black
                texto.frame = NSRect(x: 28, y: 85, width: 380, height: 32)
                texto.font = .systemFont(ofSize: 22, weight: .semibold)
                solido.addSubview(texto)
            }
            fundo.addSubview(cartao)
            janela.contentView = fundo
            janela.center()
            janela.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { print("janela=\(self.janela.windowNumber)"); fflush(stdout) }
            DispatchQueue.global().async { _ = readLine(); DispatchQueue.main.async { exit(0) } }
            return
        }
        let c = WKWebViewConfiguration()
        c.setURLSchemeHandler(Recursos(), forURLScheme: "ensaio")
        c.userContentController.add(self, name: "ponte")
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 640, height: 480), configuration: c)
        janela = NSWindow(contentRect: web.frame, styleMask: [.titled, .closable], backing: .buffered, defer: false)
        web.navigationDelegate = self
        janela.contentView = web
        janela.makeKeyAndOrderFront(nil)
        web.load(URLRequest(url: URL(string: "ensaio://local/")!))
        if CommandLine.arguments.contains("--ponte") {
            let remotoConfig = WKWebViewConfiguration()
            remotoConfig.userContentController.add(self, name: "ponte")
            let outro = WKWebView(frame: web.frame, configuration: remotoConfig)
            remoto = outro
            outro.loadHTMLString("<script>window.webkit.messageHandlers.ponte.postMessage({caso:'remota',operacao:'ler'})</script>", baseURL: URL(string: "https://remoto.invalid/"))
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) { fputs("tempo esgotado\n", stderr); exit(2) }
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { etapa("falha navegacao") }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { etapa("falha navegacao provisoria") }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { etapa("processo web encerrado") }
    func userContentController(_ userContentController: WKUserContentController, didReceive m: WKScriptMessage) {
        if CommandLine.arguments.contains("--ponte") && !testeConcluido {
            guard let body = m.body as? [String: Any], let caso = body["caso"] as? String,
                  ["local", "desconhecida", "limite", "excesso", "remota", "subquadro", "data", "nan"].contains(caso),
                  body["operacao"] is String else { return }
            let aceita = autoriza(m)
            if caso == "limite" || caso == "excesso", JSONSerialization.isValidJSONObject(body),
               let dados = try? JSONSerialization.data(withJSONObject: body) { etapa("\(caso):bytes=\(dados.count)") }
            print("\(caso):\(aceita ? "aceita" : "recusa")")
            fflush(stdout)
            contagemPonte += 1
            if contagemPonte == 8 {
                testeConcluido = true
                web.load(URLRequest(url: URL(string: "ensaio://local/tela")!))
            }
            return
        }
        guard autoriza(m), let body = m.body as? [String: Any], let operacao = body["operacao"] as? String else { return }
        if operacao == "pronta" { etapa("pronta recebida") }
        if operacao == "ler" { etapa("ler recebida") }
        if operacao == "pronta", let total = body["total"] as? Int, total == 10000 {
            if CommandLine.arguments.contains("--observacao-rede") {
                print("observacao-pronta"); fflush(stdout)
                DispatchQueue.global().async { _ = readLine(); DispatchQueue.main.async { exit(0) } }
                return
            }
            print(CommandLine.arguments.contains("--ponte") ? "tela:pronta" : "tela-pronta tarefas=\(total)"); fflush(stdout); exit(0)
        }
        guard operacao == "ler" else { return }
        let args = CommandLine.arguments
        let externo = args.contains("--tela-banco")
        guard let path = externo ? (args.count > 2 ? args[2] : nil) : Bundle.main.path(forResource: "tarefas", ofType: "sqlite") else { return }
        var banco: OpaquePointer?
        guard sqlite3_open_v2(path, &banco, SQLITE_OPEN_READONLY, nil) == SQLITE_OK else { exit(3) }
        defer { sqlite3_close(banco) }
        if externo && args.count > 3 && args[3] != "-" {
            guard (try? selecionarCifra(banco)) != nil else { etapa("cifra indisponivel"); exit(6) }
            let consultaChave: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: args[3], kSecAttrAccount as String: "banco-sintetico", kSecReturnData as String: true]
            var retorno: CFTypeRef?
            let status = SecItemCopyMatching(consultaChave as CFDictionary, &retorno)
            guard status == errSecSuccess, let chave = retorno as? Data else { etapa("chave indisponivel"); exit(5) }
            let resultado = chave.withUnsafeBytes { sqlite3_key_local(banco, $0.baseAddress, Int32($0.count)) }
            guard resultado == SQLITE_OK else { etapa("chave sqlite recusada"); exit(6) }
        }
        var consulta: OpaquePointer?
        guard sqlite3_prepare_v2(banco, "select titulo from tasks order by id", -1, &consulta, nil) == SQLITE_OK else { exit(4) }
        defer { sqlite3_finalize(consulta) }
        var total = 0
        var titulos: [String] = []
        while sqlite3_step(consulta) == SQLITE_ROW {
            total += 1
            if titulos.count < 25, let texto = sqlite3_column_text(consulta, 0) { titulos.append(String(cString: texto)) }
        }
        etapa("SQLite lido")
        if externo { etapa(args[3] == "-" ? "banco externo claro lido" : "banco externo cifrado lido") }
        let json = try! JSONSerialization.data(withJSONObject: ["total": total, "titulos": titulos])
        web.evaluateJavaScript("receber(\(String(decoding: json, as: UTF8.self)))")
    }
}
@_silgen_name("sqlite3_key") func sqlite3_key_local(_ db: OpaquePointer?, _ key: UnsafeRawPointer?, _ count: Int32) -> Int32
@_silgen_name("sqlite3mc_version") func sqlite3mc_version_local() -> UnsafePointer<CChar>
func selecionarCifra(_ db: OpaquePointer?) throws {
    guard sqlite3_exec(db, "PRAGMA cipher='chacha20'", nil, nil, nil) == SQLITE_OK else { throw NSError(domain: "cifra", code: Int(sqlite3_errcode(db))) }
}
func ensaioBancoVivo(cifrado: Bool) throws {
    let pasta = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("ProvaPR01", isDirectory: true)
    try FileManager.default.createDirectory(at: pasta, withIntermediateDirectories: true)
    let nome = (cifrado ? "cifrado-" : "claro-") + UUID().uuidString + ".sqlite"
    let url = pasta.appendingPathComponent(nome)
    let servico = "invalid.exemplo.ensaio.pr01." + UUID().uuidString
    let chaveConsulta: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: servico, kSecAttrAccount as String: "banco-sintetico"]
    var itemCriado = false
    defer { if itemCriado { let apagou = SecItemDelete(chaveConsulta as CFDictionary); fputs("keychain-apagou=\(apagou)\n", stderr) } }
    var db: OpaquePointer?
    guard sqlite3_open(url.path, &db) == SQLITE_OK else { throw NSError(domain: "abrir", code: 1) }
    defer { sqlite3_close(db) }
    if cifrado {
        try selecionarCifra(db)
        var chave = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, chave.count, &chave) == errSecSuccess else { throw NSError(domain: "aleatorio", code: 1) }
        var item = chaveConsulta
        item[kSecValueData as String] = Data(chave)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let adicionou = SecItemAdd(item as CFDictionary, nil)
        guard adicionou == errSecSuccess else { throw NSError(domain: "keychain", code: Int(adicionou)) }
        itemCriado = true
        var consulta = chaveConsulta
        consulta[kSecReturnData as String] = true
        var retorno: CFTypeRef?
        let leu = SecItemCopyMatching(consulta as CFDictionary, &retorno)
        guard leu == errSecSuccess, let dados = retorno as? Data else { throw NSError(domain: "keychain ler", code: Int(leu)) }
        let resultado = dados.withUnsafeBytes { sqlite3_key_local(db, $0.baseAddress, Int32($0.count)) }
        guard resultado == SQLITE_OK else { throw NSError(domain: "chave sqlite", code: Int(resultado)) }
    }
    func sql(_ comando: String) throws {
        guard sqlite3_exec(db, comando, nil, nil, nil) == SQLITE_OK else { throw NSError(domain: "sqlite", code: Int(sqlite3_errcode(db))) }
    }
    try sql("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA wal_autocheckpoint=0; PRAGMA temp_store=MEMORY; CREATE TABLE tasks (id INTEGER PRIMARY KEY, titulo TEXT);")
    let inicio = Date()
    try sql("BEGIN IMMEDIATE;")
    for i in 1...10000 { try sql("INSERT INTO tasks VALUES (\(i), 'MARCADOR-SINTETICO-PR01-\(i)');") }
    try sql("COMMIT;")
    let escrita = Date().timeIntervalSince(inicio)
    let t = Date()
    var consulta: OpaquePointer?
    guard sqlite3_prepare_v2(db, "SELECT titulo FROM tasks ORDER BY id", -1, &consulta, nil) == SQLITE_OK else { throw NSError(domain: "consulta", code: 1) }
    var total = 0
    while sqlite3_step(consulta) == SQLITE_ROW { total += 1 }
    sqlite3_finalize(consulta)
    let leitura = Date().timeIntervalSince(t)
    print("cifra-viva-pronto caminho=\(url.path) modo=\(cifrado ? "cifrado" : "claro") servico=\(cifrado ? servico : "-") total=\(total) escrita_ms=\(escrita * 1000) leitura_ms=\(leitura * 1000) biblioteca=\(String(cString: sqlite3mc_version_local()))")
    fflush(stdout)
    _ = readLine()
}
if CommandLine.arguments.contains("--cifra-viva") || CommandLine.arguments.contains("--claro-vivo") {
    do { try ensaioBancoVivo(cifrado: CommandLine.arguments.contains("--cifra-viva")) }
    catch { fputs("banco vivo falhou: \(error)\n", stderr); exit(1) }
    exit(0)
}
func consultaChaveInterrupcoes(_ servico: String) -> [String: Any] {
    precondition(servico.hasPrefix("invalid.exemplo.ensaio.cor2."))
    return [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: servico, kSecAttrAccount as String: "interrupcoes-sinteticas"]
}
func chaveInterrupcoes(_ servico: String) throws -> Data {
    var consulta = consultaChaveInterrupcoes(servico)
    consulta[kSecReturnData as String] = true
    var resultado: CFTypeRef?
    let status = SecItemCopyMatching(consulta as CFDictionary, &resultado)
    guard status == errSecSuccess, let chave = resultado as? Data else { throw NSError(domain: "keychain", code: Int(status)) }
    return chave
}
func criarChaveInterrupcoes(_ servico: String) throws {
    var bytes = [UInt8](repeating: 0, count: 32)
    guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { throw NSError(domain: "aleatorio", code: 1) }
    var item = consultaChaveInterrupcoes(servico)
    item[kSecValueData as String] = Data(bytes)
    item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    let status = SecItemAdd(item as CFDictionary, nil)
    guard status == errSecSuccess else { throw NSError(domain: "keychain criar", code: Int(status)) }
    print("chave-criada")
}
func apagarChaveInterrupcoes(_ servico: String) throws {
    let status = SecItemDelete(consultaChaveInterrupcoes(servico) as CFDictionary)
    guard status == errSecSuccess else { throw NSError(domain: "keychain apagar", code: Int(status)) }
    print("chave-apagada")
}
func abrirBancoInterrupcoes(_ servico: String) throws -> (OpaquePointer?, URL) {
    let sufixo = String(servico.dropFirst("invalid.exemplo.ensaio.cor2.".count))
    guard UUID(uuidString: sufixo) != nil else { throw NSError(domain: "identificador", code: 1) }
    let pasta = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("ProvaPR01", isDirectory: true)
    try FileManager.default.createDirectory(at: pasta, withIntermediateDirectories: true)
    let url = pasta.appendingPathComponent("interrupcoes-cifradas-\(sufixo).sqlite")
    var db: OpaquePointer?
    guard sqlite3_open(url.path, &db) == SQLITE_OK else { throw NSError(domain: "abrir", code: 1) }
    do {
        try selecionarCifra(db)
        let chave = try chaveInterrupcoes(servico)
        guard chave.withUnsafeBytes({ sqlite3_key_local(db, $0.baseAddress, Int32($0.count)) }) == SQLITE_OK else { throw NSError(domain: "chave sqlite", code: 1) }
    } catch { sqlite3_close(db); throw error }
    return (db, url)
}
func valorInteiro(_ db: OpaquePointer?, _ sql: String) throws -> Int {
    var stmt: OpaquePointer?
    guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else { throw NSError(domain: "consulta", code: Int(sqlite3_errcode(db))) }
    defer { sqlite3_finalize(stmt) }
    guard sqlite3_step(stmt) == SQLITE_ROW else { throw NSError(domain: "linha", code: Int(sqlite3_errcode(db))) }
    return Int(sqlite3_column_int64(stmt, 0))
}
func verificarInterrupcoes(_ servico: String, rodada: Int) throws {
    let (db, _) = try abrirBancoInterrupcoes(servico)
    defer { sqlite3_close(db) }
    var stmt: OpaquePointer?
    guard sqlite3_prepare_v2(db, "PRAGMA integrity_check", -1, &stmt, nil) == SQLITE_OK else { throw NSError(domain: "integridade", code: 1) }
    guard sqlite3_step(stmt) == SQLITE_ROW, let texto = sqlite3_column_text(stmt, 0), String(cString: texto) == "ok" else { sqlite3_finalize(stmt); throw NSError(domain: "integridade", code: 2) }
    sqlite3_finalize(stmt)
    let confirmadas = try valorInteiro(db, "SELECT count(*) FROM dados WHERE tipo=0")
    let extra = try valorInteiro(db, "SELECT count(*) FROM dados WHERE tipo=1 AND rodada=\(rodada)")
    var wal: OpaquePointer?
    guard sqlite3_prepare_v2(db, "PRAGMA journal_mode", -1, &wal, nil) == SQLITE_OK else { throw NSError(domain: "wal", code: 1) }
    guard sqlite3_step(wal) == SQLITE_ROW, let journal = sqlite3_column_text(wal, 0), String(cString: journal) == "wal" else { sqlite3_finalize(wal); throw NSError(domain: "wal", code: 2) }
    sqlite3_finalize(wal)
    let modo = try valorInteiro(db, "PRAGMA synchronous")
    guard confirmadas == 2 * rodada, extra == 0 || extra == 128, modo == 2 else { throw NSError(domain: "recuperacao", code: 1) }
    print("integridade=ok confirmadas=\(confirmadas) extra=\(extra) journal=WAL synchronous=FULL")
}
var marcaCommit = false
var pausarCommit = false
func executarGravador() throws {
    let rodada = Int(CommandLine.arguments[2])!
    pausarCommit = CommandLine.arguments[3] == "pausa"
    let servico = CommandLine.arguments[4]
    let (db, url) = try abrirBancoInterrupcoes(servico)
    defer { sqlite3_close(db) }
    func executar(_ sql: String) throws {
        guard sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else { throw NSError(domain: "sqlite", code: Int(sqlite3_errcode(db))) }
    }
    try executar("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS dados (rodada INTEGER, tipo INTEGER, seq INTEGER, PRIMARY KEY(rodada,tipo,seq));")
    guard try valorInteiro(db, "PRAGMA synchronous") == 2 else { throw NSError(domain: "synchronous", code: 1) }
    print("banco=\(url.path)"); fflush(stdout)
    try executar("BEGIN IMMEDIATE; INSERT INTO dados VALUES (\(rodada),0,1),(\(rodada),0,2); COMMIT;")
    print("confirmada=\(rodada)"); fflush(stdout)
    try executar("BEGIN IMMEDIATE;")
    for i in 1...128 { try executar("INSERT INTO dados VALUES (\(rodada),1,\(i));") }
    sqlite3_progress_handler(db, 1, { _ in
        if marcaCommit {
            marcaCommit = false
            print("commit-iniciado"); fflush(stdout)
            if pausarCommit { raise(SIGSTOP) }
        }
        return 0
    }, nil)
    marcaCommit = true
    try executar("COMMIT;")
    sqlite3_progress_handler(db, 0, nil, nil)
    while true { sleep(1) }
}
let argumentos = CommandLine.arguments
if argumentos.count >= 3 && ["--chave-criar", "--chave-apagar", "--verificar"].contains(argumentos[1]) {
    do {
        if argumentos[1] == "--chave-criar" { try criarChaveInterrupcoes(argumentos[2]) }
        if argumentos[1] == "--chave-apagar" { try apagarChaveInterrupcoes(argumentos[2]) }
        if argumentos[1] == "--verificar", argumentos.count == 4, let rodada = Int(argumentos[3]) { try verificarInterrupcoes(argumentos[2], rodada: rodada) }
        else if argumentos[1] == "--verificar" { throw NSError(domain: "argumentos", code: 1) }
    } catch { fputs("ensaio interrompido: \(error)\n", stderr); exit(1) }
    exit(0)
}
if argumentos.count == 5 && argumentos[1] == "--gravador" {
    do { try executarGravador() } catch { fputs("gravador: \(error)\n", stderr); exit(1) }
    exit(0)
}
let app = NSApplication.shared
let delegado = Aplicativo()
app.delegate = delegado
app.run()
