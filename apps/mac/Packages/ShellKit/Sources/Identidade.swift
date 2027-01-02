/// Com que nome o macOS conhece o app. É neutro e permanente: o nome que a pessoa vê vem de
/// `produto.json` e pode mudar, estes não. `apps/mac/identidade.json` repete os valores para a
/// compilação, e um teste compara os dois.
public enum Identidade {
    public static let identificador = "br.organizacaopessoal.mac"
    public static let esquemaDeLinks = "organizacao-pessoal"
    public static let pastaDeDados = "organizacao-pessoal"
    public static let servicoDoChaveiro = "br.organizacaopessoal.mac.sessao"
    /// A origem da página. O armazenamento do WebKit é preso a ela: trocar apaga o que há nele.
    public static let esquemaDoPacote = "pacote"
    public static let hostDoPacote = "app"

    public static var inicio: String { "\(esquemaDoPacote)://\(hostDoPacote)/" }

    /// Cada identificador tem o seu item no Chaveiro: o de teste não lê o do app de verdade.
    public static func servicoDoChaveiro(para identificadorDoPacote: String) -> String {
        "\(identificadorDoPacote).sessao"
    }

    /// O app de ensaio e o de teste têm identificador próprio e não tocam nos dados do de verdade.
    public static func pasta(para identificadorDoPacote: String) -> String {
        for sufixo in ["ensaio", "teste"] where identificadorDoPacote.hasSuffix(".\(sufixo)") {
            return "\(pastaDeDados)-\(sufixo)"
        }
        return pastaDeDados
    }
}
