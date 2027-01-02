import Foundation
import ShellKit

/// As rotas do serviço para entrar de dentro do app (ADR 0141). Só o nativo as chama: sem cookie,
/// origem nem credencial, e sem seguir redirecionamento.
extension Emissao {
    /// O retorno é fixo e ninguém ouve nele: o código vem no corpo, e a troca o repete.
    static let portaDoAplicativo: UInt16 = 49152

    enum Codigo: Sendable {
        case codigo(String, conta: String)
        case recusa(RecusaDaEntrada)
    }

    private enum Volta {
        case dados([String: Any])
        case recusa(RecusaDaEntrada)
    }

    /// A lista fechada do contrato, com a frase do app para quando a do serviço não serve.
    private static let frases: [String: String] = [
        "invalido": "Confira os campos e tente de novo.",
        "senha_fraca": "Escolha outra senha.",
        "credenciais": "E-mail ou senha incorretos.",
        "sem_permissao": "Não foi possível concluir por aqui. Entre pelo navegador.",
        "conta_suspensa": "Esta conta pediu exclusão. Entre pelo navegador para desistir.",
        "email_em_uso": "Este e-mail já tem cadastro. Entre com a sua senha.",
        "aceite": "Leia e aceite os termos e a política de privacidade.",
        "versao_antiga": "Atualize o aplicativo para continuar.",
        "limite": "Muitas tentativas. Aguarde e tente novamente.",
        "desafio_necessario": "Resolva o desafio para continuar.",
        "cadastro_fechado": "A criação de contas não está disponível agora.",
        "indisponivel": "Não foi possível concluir agora. Tente de novo.",
    ]

    func opcoes(versao: String, contrato: Int) async -> OpcoesDaEntrada {
        switch await pedir("entrada", nil, versao: versao, contrato: contrato) {
        case .recusa(let recusa): return .recusa(recusa)
        case .dados(let dados):
            guard let cadastro = dados["cadastro"] as? String, ["aberto", "fechado"].contains(cadastro),
                let textos = Self.textos(dados["textos"])
            else { return .recusa(.indisponivel) }
            // O serviço só manda `envio` quando não há envio; sem o campo, há.
            return .abertas(
                cadastro: cadastro == "aberto", textos: textos,
                semEnvio: dados["envio"] as? String == "desligado")
        }
    }

    /// Com nome no pedido, cria a conta; sem nome, entra. Repetir a criação com o mesmo e-mail e a
    /// mesma senha entra na conta já criada.
    func entrar(
        _ pedido: PedidoComSenha, desafio: String, fuso: String, versao: String, contrato: Int
    ) async -> Codigo {
        var corpo: [String: Any] = [
            "email": pedido.email, "senha": pedido.senha, "code_challenge": desafio, "fuso": fuso,
        ]
        corpo["nome"] = pedido.nome
        corpo["aceite"] = pedido.aceite
        corpo["desafio"] = pedido.desafio.map { ["token": $0.token, "resposta": $0.resposta] }
        let caminho = pedido.nome == nil ? "entrar" : "criar-conta"
        switch await pedir(caminho, corpo, versao: versao, contrato: contrato, senha: pedido.senha) {
        case .recusa(let recusa): return .recusa(recusa)
        case .dados(let dados):
            guard let codigo = dados["codigo"] as? String, Expressao.casa(codigo, "[!-~]{1,4096}"),
                let conta = dados["conta"] as? String, Expressao.casa(conta, "[A-Za-z0-9_-]{1,64}")
            else { return .recusa(.indisponivel) }
            return .codigo(codigo, conta: conta)
        }
    }

    func recuperar(
        email: String, desafio: DesafioRespondido?, versao: String, contrato: Int
    ) async -> RecusaDaEntrada? {
        var corpo: [String: Any] = ["email": email]
        corpo["desafio"] = desafio.map { ["token": $0.token, "resposta": $0.resposta] }
        switch await pedir("recuperar-senha", corpo, versao: versao, contrato: contrato) {
        case .recusa(let recusa): return recusa
        case .dados: return nil
        }
    }

    private func pedir(
        _ caminho: String, _ corpo: [String: Any]?, versao: String, contrato: Int, senha: String? = nil
    ) async -> Volta {
        var pedido = URLRequest(url: aplicativo.appendingPathComponent(caminho))
        pedido.setValue(versao, forHTTPHeaderField: "x-app-version")
        pedido.setValue(String(contrato), forHTTPHeaderField: "x-app-contract")
        pedido.setValue("application/json", forHTTPHeaderField: "content-type")
        if let corpo {
            guard let dados = try? JSONSerialization.data(withJSONObject: corpo) else {
                return .recusa(.indisponivel)
            }
            pedido.httpMethod = "POST"
            pedido.httpBody = dados
        }
        let dados: Data
        let resposta: URLResponse
        do {
            (dados, resposta) = try await sessao.data(for: pedido)
        } catch let erro as URLError where Self.naoAlcancou.contains(erro.code) {
            return .recusa(.semInternet)
        } catch let erro as NSError where erro.domain == NSPOSIXErrorDomain && erro.code == Int(EPERM) {
            return .recusa(.semInternet)
        } catch {
            return .recusa(.indisponivel)
        }
        guard let lido = try? JSONSerialization.jsonObject(with: dados) as? [String: Any] else {
            return .recusa(.indisponivel)
        }
        if (resposta as? HTTPURLResponse)?.statusCode == 200, let campos = lido["data"] as? [String: Any] {
            return .dados(campos)
        }
        return .recusa(Self.recusa(lido["error"] as? [String: Any], senha: senha))
    }

    /// Só o que o contrato nomeia chega à página, e a mensagem que repetisse a senha é trocada.
    private static func recusa(_ erro: [String: Any]?, senha: String?) -> RecusaDaEntrada {
        guard let codigo = erro?["code"] as? String, let frase = frases[codigo] else {
            return .indisponivel
        }
        var mensagem = frase
        if let dita = erro?["message"] as? String, !dita.isEmpty, dita.utf16.count <= 500,
            !(senha.map { dita.contains($0) } ?? false)
        {
            mensagem = dita
        }
        let campo = (erro?["campo"] as? String).flatMap { Expressao.casa($0, "[a-z_]{1,40}") ? $0 : nil }
        var desafio: RecusaDaEntrada.Desafio?
        if let lido = erro?["desafio"] as? [String: Any], let token = lido["token"] as? String,
            let pergunta = lido["pergunta"] as? String, (1...256).contains(token.utf16.count),
            (1...300).contains(pergunta.utf16.count)
        {
            desafio = RecusaDaEntrada.Desafio(token: token, pergunta: pergunta)
        }
        return RecusaDaEntrada(
            codigo: codigo, mensagem: mensagem, campo: campo, desafio: desafio,
            textos: textos(erro?["textos"]))
    }

    /// Nulo quando não é uma lista de textos inteira e bem formada.
    private static func textos(_ valor: Any?) -> [TextoVigente]? {
        guard let lista = valor as? [[String: Any]], lista.count <= 8 else { return nil }
        let lidos = lista.compactMap { item -> TextoVigente? in
            guard let documento = item["documento"] as? String,
                Expressao.casa(documento, "[a-z_]{1,40}"), let versao = item["versao"] as? Int,
                versao >= 1
            else { return nil }
            return TextoVigente(documento: documento, versao: versao)
        }
        return lidos.count == lista.count ? lidos : nil
    }
}

extension RecusaDaEntrada {
    static let semInternet = RecusaDaEntrada(
        codigo: "sem_internet", mensagem: "Sem internet. Confira a conexão e tente de novo.")
    /// O Chaveiro não deixou guardar: nada do serviço resolve, repetir sim.
    static let semCofre = RecusaDaEntrada(
        codigo: "indisponivel", mensagem: "Não foi possível guardar o acesso neste Mac. Tente de novo.")
}
