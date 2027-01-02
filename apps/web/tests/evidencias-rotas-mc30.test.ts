/** Cada rota aponta um pedido existente e o alcance dele. Não é afirmação de cobertura integral. */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

type Linha = readonly [rota: string, arquivo: string, caso: string, alcance: string];
const PUBLICA = "rotas-publicas-mc30.test.ts";
const CASO_PUBLICO = "%s não usa uma sessão de pessoa nem devolve seu identificador";
const ROTAS: readonly Linha[] = [
  [
    "/.well-known/oauth-authorization-server/oauth",
    "oauth.banco.test.ts",
    "os metadados públicos são iguais para duas sessões",
    "Mesmo documento público com duas sessões.",
  ],
  [
    "/.well-known/oauth-protected-resource",
    PUBLICA,
    CASO_PUBLICO,
    "Metadados públicos com duas sessões.",
  ],
  [
    "/.well-known/oauth-protected-resource/api/mcp",
    PUBLICA,
    CASO_PUBLICO,
    "Metadados públicos com duas sessões.",
  ],
  ["/api", PUBLICA, CASO_PUBLICO, "Caminho sem recurso, resposta fixa."],
  ["/api/[...caminho]", PUBLICA, CASO_PUBLICO, "Caminho sem recurso, resposta fixa."],
  [
    "/api/aceite",
    "novo-aceite.banco.test.ts",
    "%s não age sobre outra conta informada no formulário",
    "Conta alheia e ausente; aceites e sessões preservados.",
  ],
  [
    "/api/aplicativo/criar-conta",
    "aplicativo-entrada.banco.test.ts",
    "cobra a versão do app, o aceite e um e-mail ainda livre",
    "E-mail em uso com outra senha não entra.",
  ],
  [
    "/api/aplicativo/entrada",
    "aplicativo-entrada.banco.test.ts",
    "diz os textos vigentes e pede a senha nova com a mesma resposta para qualquer e-mail",
    "Resposta pública, sem conta.",
  ],
  [
    "/api/aplicativo/entrar",
    "aplicativo-entrada.banco.test.ts",
    "senha errada e conta que não existe têm a mesma resposta",
    "Senha errada e conta ausente.",
  ],
  [
    "/api/aplicativo/recuperar-senha",
    "aplicativo-entrada.banco.test.ts",
    "diz os textos vigentes e pede a senha nova com a mesma resposta para qualquer e-mail",
    "Endereço ausente, resposta fixa.",
  ],
  [
    "/api/cancelar-avisos",
    "cancelamento-aviso.banco.test.ts",
    "um clique desliga apenas o e-mail de quem recebeu o código",
    "O código é autorização; só a preferência do titular muda.",
  ],
  [
    "/api/comecar-outra-conta",
    "confirmacao-email.banco.test.ts",
    "a disputa cria uma só conta vazia e conserva a conta e a sessão anteriores",
    "Disputa cria conta separada e conserva dados e sessão anteriores.",
  ],
  [
    "/api/conexoes/[servico]/autorizar",
    "conexoes/autorizacao.banco.test.ts",
    "a rota não autoriza reconexão alheia nem distingue id inexistente",
    "Conexão alheia e ausente; estado da dona preservado.",
  ],
  [
    "/api/conexoes/[servico]/chave",
    "acesso-cruzado-clickup-chave.banco.test.ts",
    "a mesma chave em duas contas não mistura nada, e a conexão alheia é como a ausente",
    "Conexão alheia e ausente; estado da dona preservado.",
  ],
  [
    "/api/conexoes/[servico]/retorno",
    "conexoes/autorizacao.banco.test.ts",
    "a rota de retorno não consome o estado de outra conta",
    "Estado alheio e ausente; dona ainda conclui.",
  ],
  [
    "/api/conexoes/google/seletor/autorizar",
    "conexoes/drive-seletor.banco.test.ts",
    "as rotas do seletor não usam conexão nem estado de outra conta",
    "Conexão alheia e ausente; estado da dona preservado.",
  ],
  [
    "/api/conexoes/google/seletor/retorno",
    "conexoes/drive-seletor.banco.test.ts",
    "as rotas do seletor não usam conexão nem estado de outra conta",
    "Estado alheio e ausente; dona ainda conclui.",
  ],
  [
    "/api/conferir-recuperacao",
    "senha.banco.test.ts",
    "o link de recuperação autoriza só sua conta mesmo com outra sessão aberta",
    "Link de recuperação é autorização; outra sessão não altera seu titular.",
  ],
  [
    "/api/confirmar-email",
    "confirmacao-email.banco.test.ts",
    "só a sessão titular confirma o link, mesmo em dois cliques",
    "Código da titular não confirma em outra sessão.",
  ],
  [
    "/api/conta",
    "cadastro.banco.test.ts",
    "e-mail já usado oferece entrar, sem nome, data nem situação",
    "Cadastro não devolve dados da conta já existente.",
  ],
  [
    "/api/entrar",
    "senha.banco.test.ts",
    "entrada recusa e-mail ausente e senha errada com a mesma mensagem",
    "Compara entrada inexistente e senha errada.",
  ],
  [
    "/api/exclusao",
    "pedido-de-exclusao.banco.test.ts",
    "a rota de exclusão %s não age sobre a conta de outra sessão",
    "POST e DELETE com conta alheia e ausente.",
  ],
  [
    "/api/mcp",
    "agentes.banco.test.ts",
    "a rota MCP não abre tarefa de outra conta nem distingue id ausente",
    "Ferramenta de detalhe, com controle positivo do dono.",
  ],
  [
    "/api/nova-senha",
    "senha.banco.test.ts",
    "o link de recuperação autoriza só sua conta mesmo com outra sessão aberta",
    "Link atua na conta que o recebeu e preserva a sessão alheia.",
  ],
  ["/api/operacao", PUBLICA, CASO_PUBLICO, "Painel fechado, resposta fixa."],
  [
    "/api/operacao/diagnostico",
    "diagnostico-rota-mc30.test.ts",
    "diagnóstico ativo não associa evento à sessão que o enviou",
    "Evento permitido, duas sessões, registro sem marcadores.",
  ],
  ["/api/operacao/vivo", PUBLICA, CASO_PUBLICO, "Sonda pública sem dado de conta."],
  [
    "/api/recuperar-senha",
    "senha.banco.test.ts",
    "recuperação responde igual e separa os links de senha e de endereço pendente",
    "Resposta pública igual para endereço presente e ausente.",
  ],
  [
    "/api/reenviar-confirmacao",
    "confirmacao-email.banco.test.ts",
    "%s não usa a conta de outra sessão",
    "Cabeçalho da conta alheia ou ausente.",
  ],
  [
    "/api/sair",
    "novo-aceite.banco.test.ts",
    "%s não age sobre outra conta informada no formulário",
    "Conta alheia e ausente; aceites e sessões preservados.",
  ],
  ["/api/saude", PUBLICA, CASO_PUBLICO, "Saúde pública sem conteúdo de conta."],
  ["/api/saude/banco", PUBLICA, CASO_PUBLICO, "Sem credencial de operação; não abre banco."],
  [
    "/api/trabalhos",
    "trabalhos.banco.test.ts",
    "pedido sem o segredo não chega ao banco, qualquer que seja a sessão",
    "Duas sessões e nenhuma, sem credencial do agendador.",
  ],
  [
    "/api/trocar-email",
    "confirmacao-email.banco.test.ts",
    "%s não usa a conta de outra sessão",
    "Cabeçalho da conta alheia ou ausente.",
  ],
  [
    "/api/trocar-senha",
    "confirmacao-email.banco.test.ts",
    "%s não usa a conta de outra sessão",
    "Cabeçalho da conta alheia ou ausente.",
  ],
  [
    "/api/v1/arquivos/[...caminho]",
    "acesso-cruzado.banco.test.ts",
    "arquivo da outra conta não abre, não se conclui e não se substitui",
    "Leitura e finalização, com armazenamento simulado.",
  ],
  [
    "/api/v1/comandos",
    "acesso-cruzado.banco.test.ts",
    "nenhum comando lê nem altera o registro da outra conta, mesmo com o identificador",
    "Comandos declarados; entradas sintéticas podem não ser válidas.",
  ],
  [
    "/api/v1/consultas/[nome]",
    "acesso-cruzado.banco.test.ts",
    "nenhuma consulta, pela rota ou por dentro, mostra algo da outra conta",
    "Consultas declaradas; não inclui todos os provedores reais.",
  ],
  [
    "/api/v1/exportacao/[[...parte]]",
    "exportacao-aceite.banco.test.ts",
    "entrega a cópia com aceite pendente e mantém as demais consultas bloqueadas",
    "Download da parte alheia comparado com parte ausente.",
  ],
  [
    "/api/v1/extratos/previa",
    "previa-extrato.banco.test.ts",
    "confere no serviço, sem gravar nem revelar a conta para outra pessoa",
    "Prévia de conta alheia e ausente, com controle positivo.",
  ],
  [
    "/api/v1/lote-de-consultas",
    "acesso-cruzado.banco.test.ts",
    "as rotas de consulta e lote não revelam tarefa de outra conta",
    "Detalhe de tarefa alheia e ausente, com controle positivo.",
  ],
  [
    "/api/v1/privadas/[nome]",
    "acesso-cruzado.banco.test.ts",
    "nenhuma leitura privada abre o que é da outra conta",
    "Operações privadas declaradas; entradas podem ser inválidas.",
  ],
  [
    "/api/v1/capas/[coverId]",
    "capas.banco.test.ts",
    "a imagem passa pelo servidor, só para quem tem sessão",
    "Sem sessão e com cookie inventado; a capa não é registro de nenhuma conta.",
  ],
  [
    "/api/v1/rascunhos/chave",
    "rascunho.banco.test.ts",
    "a rota não entrega nem altera a chave de outra conta",
    "Sessão de outra conta e id alheio ou ausente.",
  ],
  [
    "/api/v1/sync/recebimento",
    "../../mac/tests/recebimento.banco.test.ts",
    "a carga e o diário obedecem a conta, a capacidade e a situação do aparelho",
    "Cursor de outra conta ou ausente com token do aparelho.",
  ],
  [
    "/api/v1/timbro/[...caminho]",
    "timbro.banco.test.ts",
    "a rota Timbro %s trata publicação alheia como inexistente e preserva a dona",
    "GET e DELETE de publicação; PUT de transcrição tem outro caso.",
  ],
  [
    "/api/webhooks/clickup/[canal]",
    "clickup-avisos.banco.test.ts",
    "isola canais e não aceita a assinatura da outra conta",
    "Aviso do canal A para canal B ou ausente; A continua aceito.",
  ],
  [
    "/oauth/[...caminho]",
    "oauth.banco.test.ts",
    "no aceite, usar outra conta sai do navegador e volta à entrada do mesmo pedido",
    "Troca de conta no aceite; outros subcaminhos têm casos próprios.",
  ],
];

it("aponta pedido e alcance para cada rota presente na aplicação", () => {
  const existentes = Object.keys(
    import.meta.glob(["../app/**/route.ts", "../app/.well-known/**/route.ts"]),
  ).map((arquivo) => arquivo.replace("../app", "").replace(/\/route\.ts$/, ""));
  const presentes = new Set(existentes);
  const mapa = new Map<string, Linha>();
  for (const linha of ROTAS) {
    const [rota, arquivo, caso, alcance] = linha;
    expect(mapa.has(rota), rota).toBe(false);
    expect(alcance, rota).not.toBe("");
    if (presentes.has(rota)) {
      const conteudo = readFileSync(new URL(arquivo, import.meta.url), "utf8");
      expect(conteudo, `${rota}: ${arquivo}`).toContain(caso);
    }
    mapa.set(rota, linha);
  }
  expect(existentes.length).toBeGreaterThan(30);
  expect(existentes.filter((rota) => !mapa.has(rota))).toEqual([]);
});
