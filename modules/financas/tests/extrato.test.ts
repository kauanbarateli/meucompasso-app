import { expect, it } from "vitest";
import { mapaDoExtrato } from "../contrato.ts";
import {
  lerExtratoCsv,
  type MapaDoExtrato,
  planejarReversaoDoExtrato,
  preverExtrato,
  protegerTextoNaPlanilha,
} from "../dominio.ts";

const mapa: MapaDoExtrato = {
  colunas: { dia: 0, descricao: 1, valor: 2 },
  data: "dia_mes_ano",
  decimal: ",",
  sinalPositivo: "entrada",
  primeiraLinha: "cabecalho",
};
const bytes = (texto: string) => new TextEncoder().encode(texto);

it("lê UTF-8 com marca, ponto e vírgula, aspas e compras repetidas sem descartá-las", () => {
  const lido = lerExtratoCsv(
    bytes(
      '\uFEFFData;Descrição;Valor\r\n18/03/2027;"Papelaria; azul";-32,00\r\n18/03/2027;"Papelaria; azul";-32,00',
    ),
    mapa,
  );
  expect(lido.codificacao).toBe("utf8");
  expect(lido.separador).toBe(";");
  expect(lido.linhas).toEqual([
    { linha: 2, dia: "2027-03-18", descricao: "Papelaria; azul", centavos: -3200 },
    { linha: 3, dia: "2027-03-18", descricao: "Papelaria; azul", centavos: -3200 },
  ]);
});

it("reconhece Windows-1252 e mantém texto com prefixo de fórmula como texto", () => {
  const inicio = bytes("Data;Descricao;Valor\n17/03/2027;=Energia ");
  const fim = bytes("trica;-148,00");
  const lido = lerExtratoCsv(new Uint8Array([...inicio, 0xe9, ...fim]), mapa);
  expect(lido.codificacao).toBe("windows-1252");
  expect(lido.linhas).toEqual([
    { linha: 2, dia: "2027-03-17", descricao: "=Energia étrica", centavos: -14800 },
  ]);
});

it("explica a linha com data inválida sem impedir a seguinte", () => {
  const lido = lerExtratoCsv(
    bytes("Data;Descricao;Valor\n31/02/2027;Erro;-5,00\n01/03/2027;Certo;-1,10"),
    mapa,
  );
  expect(lido.linhas[0]).toEqual({ linha: 2, erro: "data_invalida" });
  expect(lido.linhas[1]).toEqual({
    linha: 3,
    dia: "2027-03-01",
    descricao: "Certo",
    centavos: -110,
  });
});

it("respeita ponto decimal e o sinal escolhido pela pessoa", () => {
  const lido = lerExtratoCsv(bytes("data,descricao,valor\n2027-03-18,Saida,25.50"), {
    ...mapa,
    data: "ano_mes_dia",
    decimal: ".",
    sinalPositivo: "saida",
  });
  expect(lido.linhas).toEqual([
    { linha: 2, dia: "2027-03-18", descricao: "Saida", centavos: -2550 },
  ]);
});

it("recusa arquivo maior que dois megabytes ou mais de cinco mil linhas", () => {
  expect(() => lerExtratoCsv(new Uint8Array(2_000_001), mapa)).toThrow(
    "Arquivo maior que o limite.",
  );
  const muitas = `data;descricao;valor\n${"01/03/2027;x;-1,00\n".repeat(5001)}`;
  expect(() => lerExtratoCsv(bytes(muitas), mapa)).toThrow("Extrato tem mais de 5.000 linhas.");
});

it("a prévia reconhece ocorrências sem confundir duas compras iguais", () => {
  const lido = lerExtratoCsv(
    bytes("Data;Descricao;Valor\n18/03/2027;Papelaria;-32,00\n18/03/2027;Papelaria;-32,00"),
    mapa,
  );
  const previa = preverExtrato("banco-a", lido.linhas, {
    importadas: [
      {
        conta: "banco-a",
        dia: "2027-03-18",
        descricao: "Papelaria",
        centavos: -3200,
        repeticao: 1,
      },
    ],
    vinculos: [],
  });
  expect(previa.map((linha) => linha.situacao)).toEqual(["conhecida", "nova"]);
  expect(previa.map((linha) => ("repeticao" in linha ? linha.repeticao : null))).toEqual([1, 2]);
  expect(
    preverExtrato("banco-b", lido.linhas, {
      importadas: [
        {
          conta: "banco-a",
          dia: "2027-03-18",
          descricao: "Papelaria",
          centavos: -3200,
          repeticao: 1,
        },
      ],
      vinculos: [],
    }).map((linha) => linha.situacao),
  ).toEqual(["nova", "nova"]);
});

it("propõe vínculo pelo valor e até três dias, sem vincular automaticamente", () => {
  const lido = lerExtratoCsv(
    bytes("Data;Descricao;Valor\n18/03/2027;Energia;-148,00\n19/03/2027;Papelaria;-32,00"),
    mapa,
  );
  const previa = preverExtrato("banco-a", lido.linhas, {
    importadas: [],
    vinculos: [
      { id: "conta", tipo: "conta_a_pagar", dia: "2027-03-15", centavos: -14800, version: 2 },
      { id: "longe", tipo: "lancamento", dia: "2027-03-14", centavos: -14800, version: 1 },
    ],
  });
  expect(previa[0]).toMatchObject({ situacao: "possivel_vinculo", possiveis: [{ id: "conta" }] });
  expect(previa[1]).toMatchObject({ situacao: "nova" });
});

it.each(["=SOMA(1;2)", "+1", "-texto", "@valor", "  =SOMA(1;2)", "\t@valor"])(
  "protege %s quando for escrito para uma planilha",
  (texto) => {
    expect(protegerTextoNaPlanilha(texto)).toBe(`'${texto}`);
  },
);

it("preserva texto comum na exportação para planilha", () => {
  expect(protegerTextoNaPlanilha("Energia elétrica")).toBe("Energia elétrica");
});

it("o mapa de colunas recusa posições repetidas, inválidas e campos desconhecidos", () => {
  expect(mapaDoExtrato.safeParse(mapa).success).toBe(true);
  expect(
    mapaDoExtrato.safeParse({ ...mapa, colunas: { dia: 0, descricao: 0, valor: 2 } }).success,
  ).toBe(false);
  expect(
    mapaDoExtrato.safeParse({ ...mapa, colunas: { dia: -1, descricao: 1, valor: 2 } }).success,
  ).toBe(false);
  expect(mapaDoExtrato.safeParse({ ...mapa, decimal: "auto" }).success).toBe(false);
  expect(mapaDoExtrato.safeParse({ ...mapa, colunaExtra: "não" }).success).toBe(false);
});

it("planeja a reversão sem apagar lançamento manual nem baixa alterada", () => {
  const plano = planejarReversaoDoExtrato([
    { linha: 1, tipo: "criada", versaoCriada: 1, versaoAtual: 1 },
    { linha: 2, tipo: "criada", versaoCriada: 1, versaoAtual: 2 },
    { linha: 3, tipo: "vinculada" },
    {
      linha: 4,
      tipo: "baixada",
      versaoContaCriada: 3,
      versaoContaAtual: 3,
      versaoLancamentoCriada: 1,
      versaoLancamentoAtual: 2,
      pagamentoAtivo: true,
    },
    {
      linha: 5,
      tipo: "baixada",
      versaoContaCriada: 2,
      versaoContaAtual: 2,
      versaoLancamentoCriada: 1,
      versaoLancamentoAtual: 1,
      pagamentoAtivo: true,
    },
  ]);
  expect(plano).toEqual([
    { linha: 1, acao: "excluir_criado" },
    { linha: 2, acao: "preservar", motivo: "alterado" },
    { linha: 3, acao: "desvincular" },
    { linha: 4, acao: "preservar", motivo: "alterado" },
    { linha: 5, acao: "desfazer_baixa" },
  ]);
});

it("a prévia limitada indica vínculo sem acumular todas as possibilidades", () => {
  const linhas = [{ linha: 1, dia: "2026-03-16", descricao: "Compra sintética", centavos: -300 }];
  const vinculos = ["a", "b"].map((id) => ({
    id,
    tipo: "lancamento" as const,
    dia: "2026-03-16",
    centavos: -300,
    version: 1,
  }));
  expect(
    preverExtrato("banco", linhas, { importadas: [], vinculos, maximoDeVinculos: 1 })[0],
  ).toMatchObject({
    situacao: "possivel_vinculo",
    possiveis: [{ id: "a" }],
  });
  expect(preverExtrato("banco", linhas, { importadas: [], vinculos })[0]).toMatchObject({
    possiveis: [{ id: "a" }, { id: "b" }],
  });
});

it("reconhece FITID confiável somente na mesma identidade e recua se o banco reutiliza o identificador", () => {
  const identidade = { instituicao: "001", agencia: "123", conta: "007" };
  const linhas = [
    {
      linha: 1,
      dia: "2027-03-18",
      descricao: "Nome atualizado",
      centavos: -3200,
      fitid: "f1",
      identidadeConfiavel: true,
    },
    {
      linha: 2,
      dia: "2027-03-18",
      descricao: "Outro valor",
      centavos: -4200,
      fitid: "f3",
      identidadeConfiavel: false,
    },
    {
      linha: 3,
      dia: "2027-03-18",
      descricao: "Reutilizado",
      centavos: -5200,
      fitid: "f2",
      identidadeConfiavel: true,
    },
    {
      linha: 4,
      dia: "2027-03-18",
      descricao: "Papelaria",
      centavos: -3200,
      fitid: null,
      identidadeConfiavel: false,
    },
  ];
  const importadas = [
    {
      conta: "banco-a",
      dia: "2027-03-18",
      descricao: "Papelaria",
      centavos: -3200,
      repeticao: 1,
      ofx: { ...identidade, fitid: "f1" },
    },
    {
      conta: "banco-a",
      dia: "2027-03-18",
      descricao: "Registro anterior",
      centavos: -1200,
      repeticao: 1,
      ofx: { ...identidade, fitid: "f2" },
    },
  ];
  expect(
    preverExtrato("banco-a", linhas, { importadas, vinculos: [], identidadeOfx: identidade }).map(
      (item) => item.situacao,
    ),
  ).toEqual(["conhecida", "nova", "nova", "nova"]);
  expect(
    preverExtrato("banco-a", linhas, {
      importadas,
      vinculos: [],
      identidadeOfx: { ...identidade, conta: "outra" },
    }).map((item) => item.situacao),
  ).toEqual(["nova", "nova", "nova", "conhecida"]);
  expect(
    preverExtrato("banco-b", linhas, { importadas, vinculos: [], identidadeOfx: identidade }).every(
      (item) => item.situacao === "nova",
    ),
  ).toBe(true);
});

it("FITID repetido em registros anteriores não serve como prova de repetição", () => {
  const identidade = { instituicao: "001", agencia: null, conta: "007" };
  const anterior = {
    conta: "banco-a",
    dia: "2027-03-18",
    descricao: "Anterior",
    centavos: -100,
    repeticao: 1,
    ofx: { ...identidade, fitid: "reusado" },
  };
  const linhas = [
    {
      linha: 1,
      dia: "2027-03-18",
      descricao: "Outro nome",
      centavos: -100,
      fitid: "reusado",
      identidadeConfiavel: true,
    },
  ];
  const previa = preverExtrato("banco-a", linhas, {
    importadas: [anterior, { ...anterior, repeticao: 2 }],
    vinculos: [],
    identidadeOfx: identidade,
  });
  expect(previa[0]?.situacao).toBe("nova");
});

it("uma ocorrência anterior reconhecida pelo FITID não reconhece outra linha por coincidência de CSV", () => {
  const identidade = { instituicao: "001", agencia: null, conta: "007" };
  const importadas = [
    {
      conta: "banco",
      dia: "2027-03-18",
      descricao: "Café",
      centavos: -100,
      repeticao: 1,
      ofx: { ...identidade, fitid: "unico" },
    },
  ];
  const linhas = [
    {
      linha: 1,
      dia: "2027-03-18",
      descricao: "Café atualizado",
      centavos: -100,
      fitid: "unico",
      identidadeConfiavel: true,
    },
    { linha: 2, dia: "2027-03-18", descricao: "Café", centavos: -100 },
  ];
  expect(
    preverExtrato("banco", linhas, { importadas, vinculos: [], identidadeOfx: identidade }).map(
      (item) => item.situacao,
    ),
  ).toEqual(["conhecida", "nova"]);
  expect(
    preverExtrato("banco", [...linhas].reverse(), {
      importadas,
      vinculos: [],
      identidadeOfx: identidade,
    }).map((item) => item.situacao),
  ).toEqual(["nova", "conhecida"]);
});

it.each([
  ["aspas sem par", '"'.repeat(1_999_999)],
  ["um campo por caractere", ";".repeat(1_999_999)],
  ["linhas em branco", "\n".repeat(1_999_999)],
  ["um campo de 2 MB", `01/03/2027;${"x".repeat(1_999_000)};-1,00`],
  ["valor com milhares sem fim", `01/03/2027;x;${"1.".repeat(999_000)}`],
])("lê ou recusa arquivo CSV hostil sem travar: %s", (_nome, texto) => {
  const inicio = performance.now();
  try {
    lerExtratoCsv(bytes(texto), { ...mapa, separador: ";" });
  } catch {
    // Recusar também vale: o que se mede é o tempo.
  }
  expect(performance.now() - inicio).toBeLessThan(1_500);
});

it("caractere de controle na descrição é erro da linha, e as outras seguem", () => {
  const lido = lerExtratoCsv(
    bytes("Data;Descricao;Valor\n01/03/2027;Com\u0000nulo;-1,00\n01/03/2027;Certa;-2,00"),
    mapa,
  );
  expect(lido.linhas[0]).toEqual({ linha: 2, erro: "descricao_invalida" });
  expect(lido.linhas[1]).toMatchObject({ descricao: "Certa" });
});

const identidade = { instituicao: "001", agencia: null, conta: "007" };
const cafe = (fitid: string) => ({
  linha: 1,
  dia: "2027-03-18",
  descricao: "Café",
  centavos: -500,
  fitid,
  identidadeConfiavel: true,
});
const jaImportado = {
  conta: "banco",
  dia: "2027-03-18",
  descricao: "Café",
  centavos: -500,
  repeticao: 1,
  ofx: { ...identidade, fitid: "a" },
  registro: "lancado",
};
const doLancado = {
  id: "lancado",
  tipo: "lancamento" as const,
  dia: "2027-03-18",
  centavos: -500,
  version: 1,
};

it("compra igual com outro FITID não some: vira provável vínculo", () => {
  const referencias = {
    importadas: [jaImportado],
    vinculos: [doLancado],
    identidadeOfx: identidade,
  };
  expect(preverExtrato("banco", [cafe("b")], referencias)).toMatchObject([
    { situacao: "possivel_vinculo", possiveis: [{ id: "lancado" }] },
  ]);
  expect(preverExtrato("banco", [cafe("a")], referencias)).toMatchObject([
    { situacao: "conhecida" },
  ]);
  // Com as duas no arquivo, o lançamento já é da primeira: a segunda é nova.
  expect(preverExtrato("banco", [cafe("b"), cafe("a")], referencias)).toMatchObject([
    { situacao: "nova" },
    { situacao: "conhecida" },
  ]);
});

it("o lançamento importado que nenhuma linha reconheceu volta a ser candidato", () => {
  const referencias = { importadas: [jaImportado], vinculos: [doLancado] };
  const comOutroTexto = { linha: 1, dia: "2027-03-19", descricao: "CAFETERIA", centavos: -500 };
  expect(preverExtrato("banco", [comOutroTexto], referencias)).toMatchObject([
    { situacao: "possivel_vinculo", possiveis: [{ id: "lancado" }] },
  ]);
});

it("a reversão só retira a conta que o vínculo deu se ninguém mexeu depois", () => {
  expect(
    planejarReversaoDoExtrato([
      { linha: 1, tipo: "conta_atribuida", versaoCriada: 2, versaoAtual: 2 },
      { linha: 2, tipo: "conta_atribuida", versaoCriada: 2, versaoAtual: 3 },
    ]).map(({ acao }) => acao),
  ).toEqual(["retirar_conta", "preservar"]);
});

it("entre valores iguais em dias seguidos, o mais perto vem primeiro e não some no corte", () => {
  const dias = [9, 10, 11, 12, 13, 14, 15].map((n) => `2027-03-${String(n).padStart(2, "0")}`);
  const vinculos = dias.flatMap((dia) =>
    [1, 2].map((n) => ({
      id: `${dia}-${n}`,
      tipo: "lancamento" as const,
      dia,
      centavos: -500,
      version: 1,
    })),
  );
  const linhas = dias.map((dia, n) => ({ linha: n + 1, dia, descricao: "Café", centavos: -500 }));
  const lida = preverExtrato("banco", linhas, {
    importadas: [],
    vinculos,
    maximoDeVinculos: 5,
  });
  const doDia12 = lida[3];
  if (!doDia12 || !("possiveis" in doDia12)) throw new Error("Linha sem opções.");
  expect(doDia12.possiveis.map(({ id }) => id)).toEqual([
    "2027-03-12-1",
    "2027-03-12-2",
    "2027-03-11-1",
    "2027-03-11-2",
    "2027-03-13-1",
  ]);
});

it("mostra todas as do próprio dia, até 20, e corta em cinco só as dos outros dias", () => {
  const opcoes = (dia: string, quantas: number) =>
    Array.from({ length: quantas }, (_, n) => ({
      id: `${dia}-${n}`,
      tipo: "lancamento" as const,
      dia: `2027-03-${dia}`,
      centavos: -500,
      version: 1,
    }));
  const linha = { linha: 1, dia: "2027-03-12", descricao: "Café", centavos: -500 };
  const dias = (noDia: number) => {
    const [lida] = preverExtrato("banco", [linha], {
      importadas: [],
      vinculos: [...opcoes("11", 4), ...opcoes("12", noDia), ...opcoes("13", 4)],
      maximoNoDia: 20,
      maximoDeVinculos: 5,
    });
    if (!lida || !("possiveis" in lida)) throw new Error("Linha sem opções.");
    return lida.possiveis.map(({ dia }) => dia.slice(-2));
  };
  const fora = ["11", "11", "11", "11", "13"];
  expect(dias(8)).toEqual([...Array(8).fill("12"), ...fora]);
  expect(dias(25)).toEqual([...Array(20).fill("12"), ...fora]);
});
