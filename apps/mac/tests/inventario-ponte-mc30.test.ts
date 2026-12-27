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
type Linha = { toca: boolean; motivo: string; prova?: readonly [string, string] };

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
  abrirCriacaoDeConta: {
    toca: true,
    motivo: "Abre endereço fixo e devolve situação de entrada.",
    prova: ["App/Tests/CascaTests/CascaTests.swift", "testRespostasDaEntradaConferemAConta"],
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
  diagnostico: { toca: false, motivo: "Recebe apenas código e tela enumerados." },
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

// Cada ação precisa de revisão própria; esta lista não declara que a prova passou.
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
    if (linha.prova) {
      const [arquivo, caso] = linha.prova;
      const conteudo = readFileSync(new URL(`../${arquivo}`, import.meta.url), "utf8");
      expect(conteudo, `${tipo}: ${arquivo}`).toContain(`func ${caso}(`);
    }
  }
});
