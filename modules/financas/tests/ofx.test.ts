import { expect, it, vi } from "vitest";
import { lerExtratoOfx } from "../dominio.ts";

const utf8 = (texto: string) => new TextEncoder().encode(texto);
const cabecalho = "OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\nENCODING:USASCII\nCHARSET:1252\n\n";
const sgml = (linhas: string, moeda = "BRL") =>
  `${cabecalho}<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>${moeda}\n<BANKACCTFROM><BANKID>001\n<BRANCHID>1234\n<ACCTID>0007\n<ACCTTYPE>CHECKING\n</BANKACCTFROM><BANKTRANLIST>${linhas}</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
const transacao = (fitid: string, valor: string, nome = "Café") =>
  `<STMTTRN><TRNTYPE>DEBIT\n<DTPOSTED>20270318120000[-3:BRT]\n<TRNAMT>${valor}\n<FITID>${fitid}\n<NAME>${nome}\n</STMTTRN>`;
const xml = (transacoes: string, prologo = '<?xml version="1.0" encoding="UTF-8"?>') =>
  `${prologo}<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL</CURDEF><BANKACCTFROM><BANKID>001</BANKID><ACCTID>0007</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM><BANKTRANLIST>${transacoes}</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
const transacaoXml = (id: string, valor: string) =>
  `<STMTTRN><DTPOSTED>20270318</DTPOSTED><TRNAMT>${valor}</TRNAMT><FITID>${id}</FITID><NAME>Água &amp; luz</NAME></STMTTRN>`;

it("lê OFX 1 com Windows-1252 declarado, conta, FITID, data civil e centavos com sinal", () => {
  const original = sgml(transacao("id-1", "-148.01"));
  const partes = original.split("é");
  const bytes = new Uint8Array([...utf8(partes[0] ?? ""), 0xe9, ...utf8(partes[1] ?? "")]);
  expect(lerExtratoOfx(bytes)).toMatchObject({
    versao: "sgml",
    codificacao: "windows-1252",
    instituicao: "001",
    agencia: "1234",
    conta: "0007",
    moeda: "BRL",
    linhas: [
      {
        linha: 1,
        dia: "2027-03-18",
        descricao: "Café",
        centavos: -14801,
        fitid: "id-1",
        identidadeConfiavel: true,
      },
    ],
  });
});

it("lê OFX 2 XML UTF-8 com BOM e entidades internas predefinidas", () => {
  const lido = lerExtratoOfx(utf8(`\uFEFF${xml(transacaoXml("x1", "+0.29"))}`));
  expect(lido).toMatchObject({
    versao: "xml",
    codificacao: "utf8",
    agencia: null,
    linhas: [
      {
        linha: 1,
        dia: "2027-03-18",
        descricao: "Água & luz",
        centavos: 29,
        fitid: "x1",
        identidadeConfiavel: true,
      },
    ],
  });
});

it("não elimina FITID repetido, mesmo quando há valores diferentes", () => {
  const lido = lerExtratoOfx(
    utf8(sgml(transacao("repetido", "-1.00", "Um") + transacao("repetido", "-2.00", "Dois"))),
  );
  expect(lido.linhas).toMatchObject([
    { linha: 1, centavos: -100, fitid: "repetido", identidadeConfiavel: false },
    { linha: 2, centavos: -200, fitid: "repetido", identidadeConfiavel: false },
  ]);
});

it("marca FITID ausente como não confiável e não o usa para deduplicar", () => {
  const registro = transacao("X", "10.00").replace("<FITID>X\n", "");
  expect(lerExtratoOfx(utf8(sgml(registro))).linhas).toMatchObject([
    { fitid: null, identidadeConfiavel: false, centavos: 1000 },
  ]);
});

it("recusa outra moeda e substituições de moeda por lançamento", () => {
  expect(() => lerExtratoOfx(utf8(sgml(transacao("x", "1.00"), "USD")))).toThrow(/moeda/i);
  const comMoeda = transacaoXml("x", "1.00").replace(
    "</STMTTRN>",
    "<CURRENCY><CURSYM>USD</CURSYM></CURRENCY></STMTTRN>",
  );
  expect(() => lerExtratoOfx(utf8(xml(comMoeda)))).toThrow(/moeda/i);
});

it("ignora referência externa no DOCTYPE sem acessar a rede e recusa entidades declaradas", () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  try {
    const prologo = '<?xml version="1.0"?><!DOCTYPE OFX SYSTEM "https://example.invalid/ofx.dtd">';
    expect(lerExtratoOfx(utf8(xml(transacaoXml("x", "1.00"), prologo))).linhas).toHaveLength(1);
    expect(fetch).not.toHaveBeenCalled();
    const malicioso =
      '<?xml version="1.0"?><!DOCTYPE OFX [<!ENTITY x SYSTEM "https://example.invalid/x">]>';
    expect(() => lerExtratoOfx(utf8(xml(transacaoXml("x", "1.00"), malicioso)))).toThrow();
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    fetch.mockRestore();
  }
});

it("mantém erros por transação sem converter datas ou decimais inválidos", () => {
  const linhas =
    transacao("a", "1.234").replace("20270318", "20270231") +
    transacao("b", "1.001") +
    transacao("c", "0.10");
  expect(lerExtratoOfx(utf8(sgml(linhas))).linhas).toMatchObject([
    { linha: 1, erro: "data_invalida" },
    { linha: 2, erro: "valor_invalido" },
    { linha: 3, centavos: 10 },
  ]);
});

it("recusa além de 2 MB ou 5.000 transações sem arredondar nem descartar", () => {
  expect(() => lerExtratoOfx(new Uint8Array(2_000_001))).toThrow(/limite/i);
  expect(() => lerExtratoOfx(utf8(sgml(transacao("x", "1.00").repeat(5001))))).toThrow(/5\.000/);
});

it("não mistura extratos de contas diferentes e recusa XML incompleto", () => {
  const arquivo = xml(transacaoXml("x", "1.00"));
  expect(() =>
    lerExtratoOfx(utf8(arquivo.replace("</STMTRS>", "</STMTRS><STMTRS></STMTRS>"))),
  ).toThrow();
  expect(() => lerExtratoOfx(utf8(arquivo.replace("</TRNAMT>", "")))).toThrow();
});

it("aceita XML UTF-16LE com marca de ordem de bytes", () => {
  const entrada = xml(transacaoXml("x", "5.20"), '<?xml version="1.0" encoding="UTF-16"?>');
  const bytes = new Uint8Array(2 + entrada.length * 2);
  bytes[0] = 0xff;
  bytes[1] = 0xfe;
  for (let i = 0; i < entrada.length; i++) {
    const codigo = entrada.charCodeAt(i);
    bytes[2 + i * 2] = codigo & 255;
    bytes[3 + i * 2] = codigo >> 8;
  }
  expect(lerExtratoOfx(bytes)).toMatchObject({
    codificacao: "utf16le",
    linhas: [{ centavos: 520 }],
  });
});

it("não aceita transação fora da lista bancária nem referência a entidade desconhecida", () => {
  const entrada = xml(transacaoXml("x", "1.00"));
  expect(() =>
    lerExtratoOfx(utf8(entrada.replace("</STMTRS>", `${transacaoXml("fora", "2.00")}</STMTRS>`))),
  ).toThrow();
  expect(() => lerExtratoOfx(utf8(entrada.replace("Água &amp; luz", "&externa;")))).toThrow();
});

it("mantém transações idênticas com FITID repetido para conferência", () => {
  const repetida = transacao("mesmo", "-3.15", "Exemplo");
  expect(lerExtratoOfx(utf8(sgml(repetida + repetida))).linhas).toMatchObject([
    { centavos: -315, fitid: "mesmo", identidadeConfiavel: false },
    { centavos: -315, fitid: "mesmo", identidadeConfiavel: false },
  ]);
});

it("rejeita valor zero e estouro sem perder as outras linhas", () => {
  const linhas =
    transacao("a", "0.00") + transacao("b", "10000000.00") + transacao("c", "9999999.99");
  expect(lerExtratoOfx(utf8(sgml(linhas))).linhas).toMatchObject([
    { erro: "valor_invalido" },
    { erro: "valor_invalido" },
    { centavos: 999_999_999 },
  ]);
});

it("limita campos não confiáveis e não entrega FITID acima do teto", () => {
  const grande = "x".repeat(256);
  expect(lerExtratoOfx(utf8(sgml(transacao(grande, "1.00")))).linhas).toMatchObject([
    { fitid: null, identidadeConfiavel: false },
  ]);
  expect(() => lerExtratoOfx(utf8(sgml(transacao("x", "1.00", "x".repeat(4097)))))).toThrow(
    /limite/i,
  );
});

it.each([
  ["marcas que nunca fecham", `<OFX>${"<".repeat(1_999_000)}`],
  ["marcas que só fecham no fim", `<OFX>${"<".repeat(1_999_000)}>`],
  ["comentários que nunca fecham", `<OFX>${"<!--".repeat(499_000)}`],
  ["espaços dentro das marcas", `<OFX>${`<a${" ".repeat(4_000)}x>`.repeat(490)}`],
  ["marca de 2 MB", `<OFX><a${" x=''".repeat(390_000)}>`],
  ["declarações no cabeçalho", `${"<!DOCTYPE ".repeat(190_000)}<OFX>`],
  ["declaração XML sem fim", `<?xml${" ".repeat(1_999_000)}<OFX>`],
  ["texto no pai de muitos filhos", `<?OFX a?><OFX>${" ".repeat(4_000)}${"<a/>".repeat(99_000)}`],
  ["entidade sem fim", `<OFX><a>&${"a".repeat(1_999_000)}</a></OFX>`],
])("recusa arquivo hostil sem travar: %s", (_nome, texto) => {
  const bytes = utf8(texto);
  expect(bytes.byteLength).toBeLessThanOrEqual(2_000_000);
  const inicio = performance.now();
  expect(() => lerExtratoOfx(bytes)).toThrow();
  // Folga larga para a máquina de prova: a leitura com volta atrás levava minutos.
  expect(performance.now() - inicio).toBeLessThan(1_500);
});
