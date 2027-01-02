/** Catálogo da ponte: prova de classificação, não substitui provas de isolamento. */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import esquema from "../../../contracts/ponte-mac/v1/pedido.schema.json" with { type: "json" };

type Molde = {
  oneOf?: Molde[];
  properties?: {
    type?: { const?: string; enum?: string[] };
    action?: { const?: string; enum?: string[] };
  };
};
type Linha = {
  toca: boolean;
  motivo: string;
  prova?: readonly [string, string];
  provas?: readonly (readonly [string, string])[];
};

// A classificação é conservadora: também conta dado enviado pela página e estado local.
const TIPOS: Record<string, Linha> = {
  abrirAceite: {
    toca: true,
    motivo: "Abre endereço fixo e devolve situação de entrada.",
    prova: ["App/Tests/CascaTests/CascaTests.swift", "testRespostasDaEntradaConferemAConta"],
  },
  abrirAgendaGoogle: {
    toca: true,
    motivo: "Abre endereço fixo e devolve situação de entrada.",
    prova: ["App/Tests/CascaTests/CascaTests.swift", "testRespostasDaEntradaConferemAConta"],
  },
  abrirArquivo: { toca: true, motivo: "Abre arquivo identificado pela conta." },
  abrirConexoes: {
    toca: true,
    motivo: "Abre Contas e conexões em endereço fixo e devolve situação de entrada.",
    prova: ["App/Tests/CascaTests/CascaTests.swift", "testRespostasDaEntradaConferemAConta"],
    provas: [
      ["App/Tests/CascaTests/CascaTests.swift", "testAChaveAbreNoNavegadorAsConexoesDoServico"],
      ["Packages/ShellKit/Tests/PonteTests.swift", "testAbrirDriveGoogleNaoAceitaEnderecoDaPagina"],
    ],
  },
  abrirConfirmacaoDeEmail: {
    toca: true,
    motivo: "Abre perfil em endereço fixo e devolve situação de entrada.",
    prova: ["App/Tests/CascaTests/CascaTests.swift", "testRespostasDaEntradaConferemAConta"],
    provas: [
      [
        "App/Tests/CascaTests/CascaTests.swift",
        "testConfirmarOEmailAbreNoNavegadorMeuPerfilDoServico",
      ],
      ["Packages/ShellKit/Tests/PonteTests.swift", "testAbrirDriveGoogleNaoAceitaEnderecoDaPagina"],
    ],
  },
  abrirCriacaoDeConta: {
    toca: true,
    motivo: "Abre endereço fixo e devolve situação de entrada.",
    prova: ["App/Tests/CascaTests/CascaTests.swift", "testRespostasDaEntradaConferemAConta"],
  },
  abrirDocumento: {
    toca: true,
    motivo: "Abre termos ou privacidade em endereço fixo e devolve situação de entrada.",
    prova: ["App/Tests/CascaTests/CascaTests.swift", "testRespostasDaEntradaConferemAConta"],
    provas: [
      [
        "App/Tests/CascaTests/CascaTests.swift",
        "testODocumentoDoAceiteAbreNoNavegadorNoEnderecoDoServico",
      ],
    ],
  },
  abrirDriveGoogle: {
    toca: true,
    motivo: "Abre endereço fixo e devolve situação de entrada.",
    prova: ["App/Tests/CascaTests/CascaTests.swift", "testRespostasDaEntradaConferemAConta"],
  },
  acesso: {
    toca: true,
    motivo: "Informa situação do acesso do aparelho.",
    prova: ["App/Tests/CascaTests/CascaTests.swift", "testRespostasDaEntradaConferemAConta"],
  },
  ajustesDaCaptura: { toca: false, motivo: "Abre ajustes nativos sem entrada de conta." },
  alertas: {
    toca: true,
    motivo: "Lê e altera escolhas locais de alertas.",
    prova: [
      "App/Tests/CascaTests/AlertasNaCascaTests.swift",
      "testATrocaDeContaTiraOsAlertasAntesDaNova",
    ],
  },
  atualizacao: { toca: false, motivo: "Consulta ou altera a atualização do aplicativo." },
  cancelarEntrada: {
    toca: true,
    motivo: "Cancela o processo de entrada.",
    prova: ["App/Tests/CascaTests/CascaTests.swift", "testRespostasDaEntradaConferemAConta"],
  },
  cancelarTransferencia: {
    toca: true,
    motivo: "Cancela transferência por identificador.",
    prova: [
      "Packages/DadosLocais/Tests/DriveNoMacTests.swift",
      "testTrocaDescartaIdentificadoresDeSelecaoETransferencia",
    ],
  },
  comandos: { toca: true, motivo: "Recebe os comandos exibidos na janela da conta." },
  conectarPorChave: {
    toca: true,
    motivo: "Guarda no serviço a chave colada, na conta aberta, sem devolvê-la.",
    prova: [
      "Packages/DadosLocais/Tests/ClienteComAcessoTests.swift",
      "testAChaveColadaVaiUmaVezAoServicoENaoVolta",
    ],
    provas: [
      ["App/Tests/CascaTests/CascaTests.swift", "testAChaveColadaVaiAoServicoSemAbrirONavegador"],
    ],
  },
  consultar: {
    toca: true,
    motivo: "Lê dados por nome e parâmetros.",
    prova: [
      "Packages/DadosLocais/Tests/ClienteComAcessoTests.swift",
      "testConsultaEnvioEPrivadaEmVooNaoChegamDepoisDaTrocaDeConta",
    ],
  },
  consultarLote: {
    toca: true,
    motivo: "Lê várias consultas por parâmetros.",
    prova: [
      "Packages/DadosLocais/Tests/LoteComAcessoTests.swift",
      "testOLoteComIdDeOutraContaEmVooNaoChegaDepoisDaTroca",
    ],
  },
  conta: {
    toca: true,
    motivo: "Identifica a conta em uso.",
    prova: [
      "Packages/DadosLocais/Tests/ClienteDaAPITests.swift",
      "testContaDeTelaQueJaFoiTrocadaNaoEDita",
    ],
  },
  copia: {
    toca: true,
    motivo: "Lê, recupera ou altera a cópia e seus arquivos.",
    prova: [
      "Packages/DadosLocais/Tests/IsolamentoDaCopiaTests.swift",
      "testExclusaoQueChegaDepoisDaTrocaNaoApagaACopia",
    ],
  },
  descartarImagem: {
    toca: true,
    motivo: "Descarta seleção de imagem identificada.",
    prova: [
      "Packages/DadosLocais/Tests/ImagemNoDriveTests.swift",
      "testTrocaDeContaInvalidaAImagemEONovoTitularNaoPodeRecortar",
    ],
  },
  criarConta: {
    toca: true,
    motivo: "Cria a conta com a senha digitada e abre o acesso dela.",
    prova: [
      "App/Tests/CascaTests/CascaTests.swift",
      "testEntrarECriarContaTrocamAJanelaPeloDestino",
    ],
  },
  diagnostico: { toca: false, motivo: "Recebe apenas código e tela enumerados." },
  entradaDoApp: {
    toca: false,
    motivo: "Lê se dá para criar conta e os textos vigentes; não leva nem devolve dado de conta.",
  },
  entrarComSenha: {
    toca: true,
    motivo: "Abre o acesso de uma conta com a senha digitada.",
    prova: [
      "App/Tests/CascaTests/CascaTests.swift",
      "testEntrarECriarContaTrocamAJanelaPeloDestino",
    ],
    provas: [
      [
        "Packages/Acesso/Tests/EntradaComSenhaTests.swift",
        "testContaDoParDiferenteDaContaDitaNaoEGuardada",
      ],
    ],
  },
  entrar: {
    toca: true,
    motivo: "Inicia a entrada de uma conta.",
    prova: ["App/Tests/CascaTests/CascaTests.swift", "testRespostasDaEntradaConferemAConta"],
  },
  enviar: {
    toca: true,
    motivo: "Envia comando com identificador de entidade.",
    prova: [
      "Packages/DadosLocais/Tests/ClienteComAcessoTests.swift",
      "testConsultaEnvioEPrivadaEmVooNaoChegamDepoisDaTrocaDeConta",
    ],
  },
  enviarPrivado: {
    toca: true,
    motivo: "Envia comando privado com identificador de entidade.",
    prova: [
      "App/Tests/CascaTests/CascaTests.swift",
      "testRespostaAtrasadaNaoChegaAJanelaDescartada",
    ],
  },
  escolherArquivos: {
    toca: true,
    motivo: "Seleciona arquivos locais que podem pertencer à pessoa.",
  },
  escolherImagem: { toca: true, motivo: "Seleciona imagem local que pode pertencer à pessoa." },
  estadoDaTransferencia: {
    toca: true,
    motivo: "Lê estado de transferência identificada.",
    prova: [
      "Packages/DadosLocais/Tests/DriveNoMacTests.swift",
      "testTrocaDescartaIdentificadoresDeSelecaoETransferencia",
    ],
  },
  iniciarEnvio: {
    toca: true,
    motivo: "Envia seleção ou transferência a uma pasta.",
    prova: [
      "Packages/DadosLocais/Tests/SondaDoDriveTests.swift",
      "testTrocaDeContaComEnviosQueFalharam",
    ],
  },
  lerImagem: {
    toca: true,
    motivo: "Lê imagem identificada.",
    prova: [
      "Packages/DadosLocais/Tests/ImagensVistasTests.swift",
      "testRespostaQueChegaComOutraContaNaoFicaGuardada",
    ],
  },
  preverExtrato: {
    toca: true,
    motivo: "Envia e recebe dados da prévia de extrato.",
    prova: [
      "Packages/DadosLocais/Tests/ClienteComAcessoTests.swift",
      "testConsultaEnvioEPrivadaEmVooNaoChegamDepoisDaTrocaDeConta",
    ],
  },
  privada: {
    toca: true,
    motivo: "Envia entrada privada à conta.",
    prova: [
      "Packages/DadosLocais/Tests/ClienteComAcessoTests.swift",
      "testConsultaEnvioEPrivadaEmVooNaoChegamDepoisDaTrocaDeConta",
    ],
  },
  recortarImagem: {
    toca: true,
    motivo: "Processa seleção e pode apontar projeto de uma conta.",
    prova: [
      "Packages/DadosLocais/Tests/ImagemNoDriveTests.swift",
      "testTrocaDeContaInvalidaAImagemEONovoTitularNaoPodeRecortar",
    ],
  },
  recuperarSenha: {
    toca: true,
    motivo: "Envia o e-mail digitado para pedir o link; a resposta não diz se há conta.",
    prova: [
      "Packages/Acesso/Tests/EntradaComSenhaTests.swift",
      "testPedirOLinkDeSenhaNovaNaoMudaOAcesso",
    ],
  },
  resumoDaBarra: {
    toca: true,
    motivo: "Recebe conta, títulos e contagens.",
    prova: [
      "App/Tests/CascaTests/ResumoDaBarraTests.swift",
      "testResumoDeOutraContaERecusadoSemMudarOAtual",
    ],
  },
  saida: {
    toca: true,
    motivo: "Lê pendências e encerra a conta.",
    prova: [
      "App/Tests/CascaTests/SaidaDaContaTests.swift",
      "testAJanelaDeUmaContaNaoSaiComOAcessoDeOutra",
    ],
  },
  widget: { toca: false, motivo: "Informa disponibilidade ou abre ajustes nativos." },
};

// As ações são associadas abaixo ao caminho Swift que decide a conta.
const ACOES: Record<string, string> = {
  "alertas/desligar": "Desliga alertas locais.",
  "alertas/esconderTitulo": "Oculta títulos de alertas.",
  "alertas/ligar": "Liga alertas locais.",
  "alertas/mostrarTitulo": "Permite mostrar títulos de alertas.",
  "alertas/pedir": "Pede permissão ao sistema.",
  "alertas/situacao": "Lê a situação dos alertas.",
  "atualizacao/adiar": "Adia a atualização do app.",
  "atualizacao/atualizar": "Inicia a atualização do app.",
  "atualizacao/situacao": "Lê a situação da atualização.",
  "copia/capaGuardar": "Guarda a miniatura identificada.",
  "copia/ler": "Lê uma página da cópia.",
  "copia/menuGuardar": "Guarda o desenho do menu da conta.",
  "copia/menuLer": "Lê o desenho guardado do menu da conta.",
  "copia/motorGravar": "Grava mudanças do motor.",
  "copia/motorLer": "Lê mudanças do motor.",
  "copia/motorReceber": "Recebe página para o motor.",
  "copia/recuperar": "Recupera a cópia ativa.",
  "copia/situacao": "Lê a situação da cópia.",
  "saida/sair": "Encerra a conta e sua cópia.",
  "saida/situacao": "Lê pendências da conta para sair.",
  "widget/ajustes": "Abre ajustes do widget.",
  "widget/situacao": "Lê a disponibilidade do widget.",
};

// Cada referência indica uma barreira e um caso que a exercita; não é prova
// de todos os efeitos de cada ação nem declaração de execução nesta revisão.
const CAMINHOS = {
  rede: [
    "Packages/DadosLocais/Sources/ClienteDaAPI.swift",
    "private func autenticado(",
    "Packages/DadosLocais/Tests/ClienteComAcessoTests.swift",
    "testConsultaEnvioEPrivadaEmVooNaoChegamDepoisDaTrocaDeConta",
  ],
  lote: [
    "Packages/DadosLocais/Sources/ClienteDaAPI.swift",
    "private func autenticado(",
    "Packages/DadosLocais/Tests/LoteComAcessoTests.swift",
    "testOLoteComIdDeOutraContaEmVooNaoChegaDepoisDaTroca",
  ],
  conta: [
    "Packages/DadosLocais/Sources/ClienteDaAPI.swift",
    "public func conta(tela:",
    "Packages/DadosLocais/Tests/ClienteDaAPITests.swift",
    "testContaDeTelaQueJaFoiTrocadaNaoEDita",
  ],
  entrada: [
    "App/Sources/Casca/Casca.swift",
    "private func responder(_ situacao:",
    "App/Tests/CascaTests/CascaTests.swift",
    "testRespostasDaEntradaConferemAConta",
  ],
  copia: [
    "App/Sources/Casca/CopiaNoMac.swift",
    "private func corresponde(",
    "App/Tests/CascaTests/CopiaNoMacTests.swift",
    "testPedidosDaCopiaDaTelaAnteriorNaoPassamDepoisDaTroca",
  ],
  drive: [
    "Packages/DadosLocais/Sources/DriveNoMac.swift",
    "func conferirGeracao(",
    "Packages/DadosLocais/Tests/DriveNoMacTests.swift",
    "testTrocaDescartaIdentificadoresDeSelecaoETransferencia",
  ],
  imagem: [
    "Packages/DadosLocais/Sources/ImagensVistas.swift",
    "public func conferir(",
    "Packages/DadosLocais/Tests/ImagensVistasTests.swift",
    "testRespostaQueChegaComOutraContaNaoFicaGuardada",
  ],
  capa: [
    "Packages/DadosLocais/Sources/ImagemNoDrive.swift",
    "func miniaturaDaCapa(",
    "Packages/DadosLocais/Tests/ImagemNoDriveTests.swift",
    "testMiniaturaDaCapaSoValeParaOObjetoTransferidoEAContaAtual",
  ],
  alertas: [
    "App/Sources/Casca/AlertasDaCasca.swift",
    "func atenderOsAlertas(",
    "App/Tests/CascaTests/AlertasNaCascaTests.swift",
    "testATrocaDeContaTiraOsAlertasAntesDaNova",
  ],
  resumo: [
    "App/Sources/Casca/Casca.swift",
    "func receberResumoDaBarra(",
    "App/Tests/CascaTests/ResumoDaBarraTests.swift",
    "testResumoDeOutraContaERecusadoSemMudarOAtual",
  ],
  saida: [
    "App/Sources/Casca/SaidaDaConta.swift",
    "func atenderASaida(",
    "App/Tests/CascaTests/SaidaDaContaTests.swift",
    "testAJanelaDeUmaContaNaoSaiComOAcessoDeOutra",
  ],
  janela: [
    "App/Sources/Casca/Casca.swift",
    "guard quemPediu === webView",
    "App/Tests/CascaTests/CascaTests.swift",
    "testRespostaAtrasadaNaoChegaAJanelaDescartada",
  ],
  global: [
    "Packages/ShellKit/Sources/Ponte.swift",
    "diagnostico",
    "Packages/ShellKit/Tests/PonteTests.swift",
    "testDecideCadaCasoComoOContrato",
  ],
} as const;
type Caminho = keyof typeof CAMINHOS;

// A janela também é conferida ao entregar respostas; a tabela aponta a decisão
// adicional relevante. Diagnóstico e ajustes globais não escolhem conta.
const CAMINHO_POR_TIPO: Record<string, Caminho> = {
  abrirAceite: "entrada",
  abrirAgendaGoogle: "entrada",
  abrirArquivo: "drive",
  abrirConexoes: "entrada",
  abrirConfirmacaoDeEmail: "entrada",
  abrirCriacaoDeConta: "entrada",
  abrirDocumento: "entrada",
  abrirDriveGoogle: "entrada",
  acesso: "entrada",
  ajustesDaCaptura: "janela",
  alertas: "alertas",
  atualizacao: "janela",
  cancelarEntrada: "entrada",
  cancelarTransferencia: "drive",
  comandos: "janela",
  conectarPorChave: "rede",
  consultar: "rede",
  consultarLote: "lote",
  conta: "conta",
  copia: "copia",
  descartarImagem: "drive",
  criarConta: "entrada",
  diagnostico: "global",
  entradaDoApp: "janela",
  entrar: "entrada",
  entrarComSenha: "entrada",
  enviar: "rede",
  enviarPrivado: "rede",
  escolherArquivos: "drive",
  escolherImagem: "drive",
  estadoDaTransferencia: "drive",
  iniciarEnvio: "drive",
  lerImagem: "imagem",
  preverExtrato: "rede",
  privada: "rede",
  recortarImagem: "drive",
  recuperarSenha: "janela",
  resumoDaBarra: "resumo",
  saida: "saida",
  widget: "janela",
};
const CAMINHO_POR_ACAO: Record<string, Caminho> = {
  "alertas/desligar": "alertas",
  "alertas/esconderTitulo": "alertas",
  "alertas/ligar": "alertas",
  "alertas/mostrarTitulo": "alertas",
  "alertas/pedir": "alertas",
  "alertas/situacao": "alertas",
  "atualizacao/adiar": "janela",
  "atualizacao/atualizar": "janela",
  "atualizacao/situacao": "janela",
  "copia/capaGuardar": "capa",
  "copia/ler": "copia",
  "copia/menuGuardar": "copia",
  "copia/menuLer": "copia",
  "copia/motorGravar": "copia",
  "copia/motorLer": "copia",
  "copia/motorReceber": "copia",
  "copia/recuperar": "copia",
  "copia/situacao": "copia",
  "saida/sair": "saida",
  "saida/situacao": "saida",
  "widget/ajustes": "janela",
  "widget/situacao": "janela",
};

it("associa cada pedido e ação ao caminho Swift e ao caso que o exercita", () => {
  expect(Object.keys(CAMINHO_POR_TIPO).sort()).toEqual(Object.keys(TIPOS).sort());
  expect(Object.keys(CAMINHO_POR_ACAO).sort()).toEqual(Object.keys(ACOES).sort());
  for (const caminho of new Set([
    ...Object.values(CAMINHO_POR_TIPO),
    ...Object.values(CAMINHO_POR_ACAO),
  ])) {
    const [fonte, ponto, arquivo, caso] = CAMINHOS[caminho];
    expect(readFileSync(new URL(`../${fonte}`, import.meta.url), "utf8"), caminho).toContain(ponto);
    expect(readFileSync(new URL(`../${arquivo}`, import.meta.url), "utf8"), caminho).toContain(
      `func ${caso}(`,
    );
  }
});

it("classifica todos os tipos do contrato e aponta os casos citados", () => {
  const definicoes = esquema.$defs as unknown as Record<string, Molde>;
  const tipos = new Set<string>();
  const acoes = new Set<string>();
  for (const { $ref } of esquema.oneOf) {
    const molde = definicoes[$ref.split("/").at(-1) ?? ""];
    expect(molde, $ref).toBeDefined();
    for (const opcao of molde?.oneOf ?? (molde ? [molde] : [])) {
      const campo = opcao.properties?.type;
      const valores = campo?.const ? [campo.const] : (campo?.enum ?? []);
      expect(valores.length, $ref).toBeGreaterThan(0);
      const acao = opcao.properties?.action;
      const nomesDasAcoes = acao?.const ? [acao.const] : (acao?.enum ?? []);
      for (const valor of valores) {
        tipos.add(valor);
        for (const nome of nomesDasAcoes) acoes.add(`${valor}/${nome}`);
      }
    }
  }
  expect([...tipos].sort()).toEqual(Object.keys(TIPOS).sort());
  expect([...acoes].sort()).toEqual(Object.keys(ACOES).sort());
  expect(Object.values(ACOES).every((motivo) => motivo.length > 0)).toBe(true);
  for (const [tipo, linha] of Object.entries(TIPOS)) {
    expect(linha.motivo, tipo).not.toBe("");
    for (const [arquivo, caso] of [
      ...(linha.prova ? [linha.prova] : []),
      ...(linha.provas ?? []),
    ]) {
      const conteudo = readFileSync(new URL(`../${arquivo}`, import.meta.url), "utf8");
      expect(conteudo, `${tipo}: ${arquivo}`).toContain(`func ${caso}(`);
    }
  }
});
