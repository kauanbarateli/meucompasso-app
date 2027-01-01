import { fuso, instante, instanteDaParede } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  alterarBloco,
  criarPerfil,
  excluirPerfil,
  ID_DO_DESENHO_NOVO,
  montarCabecalho,
  moverBloco,
  perfisDaPessoa,
  renomearPerfil,
  restaurarPerfil,
  usarDesenhoNovo,
  visaoGeral,
  voltarParaArrumacao,
} from "../dominio.ts";

const regiao = fuso("America/Sao_Paulo");

describe("troca de desenho do Painel", () => {
  const registros = [
    { id: "a", lugar: { coluna: "larga" as const, ordem: 1 } },
    { id: "b", lugar: { coluna: "estreita" as const, ordem: 1 } },
  ];
  const geral = visaoGeral(registros);
  const outro = criarPerfil("01990000-0000-7000-8000-000000000099", "Desenho novo", geral);
  const pessoal = alterarBloco(outro, registros, "a", { visivel: false, tamanho: "estreita" });
  const antes = { selecionado: pessoal.id, perfis: [geral, pessoal] };

  it("copia a escolha sem tocar nos perfis e volta ao anterior pelo identificador", () => {
    const original = structuredClone(antes);
    const novo = usarDesenhoNovo(antes);
    const copia = novo?.perfis.at(-1);
    if (!novo || !copia) throw new Error("Falta o desenho novo.");
    expect(novo.selecionado).toBe("01990000-0000-7000-8000-000000000003");
    expect(copia.blocos).toEqual(pessoal.blocos);
    expect(copia.blocos[0]).not.toBe(pessoal.blocos[0]);
    expect(copia.padrao.at(-1)).toEqual({
      id: `voltar:${pessoal.id}`,
      visivel: false,
      tamanho: "larga",
    });
    const editada = moverBloco(copia, registros, "b", "subir");
    const volta = voltarParaArrumacao({ ...novo, perfis: [...antes.perfis, editada] });
    expect(volta?.selecionado).toBe(pessoal.id);
    expect(perfisDaPessoa(volta?.perfis ?? [])).toEqual(original.perfis);
    expect(antes).toEqual(original);
  });

  it("não escolhe por conta própria quando o perfil anterior sumiu", () => {
    const novo = usarDesenhoNovo(antes);
    if (!novo) throw new Error("Falta o desenho novo.");
    const semOrigem = novo.perfis.filter((item) => item.id !== pessoal.id);
    expect(voltarParaArrumacao({ ...novo, perfis: semOrigem })).toBeNull();
    expect(perfisDaPessoa(semOrigem)).toEqual([geral]);
  });

  it("protege a cópia e impede excluir o último perfil da pessoa", () => {
    const novo = usarDesenhoNovo({ selecionado: geral.id, perfis: [geral] });
    const copia = novo?.perfis.at(-1);
    if (!novo || !copia) throw new Error("Falta o desenho novo.");
    expect(renomearPerfil(copia, "Outro nome")).toBe(copia);
    expect(restaurarPerfil(copia)).toBe(copia);
    expect(excluirPerfil(novo.perfis, copia.id, copia.id).situacao).toBe("nao_encontrado");
    expect(excluirPerfil(novo.perfis, geral.id, geral.id).situacao).toBe("ultimo");
  });

  it("recusa o 51º perfil e reaproveita a vaga da cópia quando ela já existe", () => {
    const perfis = Array.from({ length: 50 }, (_, i) =>
      criarPerfil(`01990000-0000-7000-8000-0000000001${i.toString().padStart(2, "0")}`, "A", geral),
    );
    const primeiro = perfis[0];
    if (!primeiro) throw new Error("Falta o primeiro perfil.");
    expect(usarDesenhoNovo({ selecionado: primeiro.id, perfis })).toBeNull();
    const novo = usarDesenhoNovo({ selecionado: primeiro.id, perfis: perfis.slice(0, 49) });
    if (!novo) throw new Error("Há uma vaga para o desenho novo.");
    const repetido = usarDesenhoNovo({ ...novo, selecionado: primeiro.id });
    expect(repetido?.perfis).toHaveLength(50);
    expect(repetido?.perfis.filter(({ id }) => id === ID_DO_DESENHO_NOVO)).toHaveLength(1);
  });
});

describe("saudação e data do Painel", () => {
  it.each([
    ["04:59", "Boa noite, Clara."],
    ["05:00", "Bom dia, Clara."],
    ["11:59", "Bom dia, Clara."],
    ["12:00", "Boa tarde, Clara."],
    ["17:59", "Boa tarde, Clara."],
    ["18:00", "Boa noite, Clara."],
  ])("às %s usa %s", (hora, saudacao) => {
    const agora = instanteDaParede(`2027-03-16T${hora}`, regiao);
    if (!agora) throw new Error("Instante inválido no teste");
    expect(montarCabecalho({ agora, fuso: regiao, nome: "  Clara Sintética  " }).saudacao).toBe(
      saudacao,
    );
  });
  it("não deixa vírgula para nome vazio", () => {
    const agora = instante("2027-03-16T12:00:00Z");
    for (const nome of ["", "   "])
      expect(montarCabecalho({ agora, fuso: regiao, nome }).saudacao).toBe("Bom dia.");
  });
  it("usa a data civil do fuso da conta", () => {
    const agora = instante("2027-03-16T02:30:00Z");
    expect(montarCabecalho({ agora, fuso: regiao, nome: "" }).data).toContain(
      "15 de março de 2027",
    );
    expect(montarCabecalho({ agora, fuso: fuso("Asia/Tokyo"), nome: "" }).data).toContain(
      "16 de março de 2027",
    );
  });
});

it("o nome que a pessoa prefere vai inteiro", () => {
  const agora = instante("2026-03-16T12:00:00Z");
  expect(
    montarCabecalho({ agora, fuso: fuso("UTC"), nome: "Dona Sintética", inteiro: true }).saudacao,
  ).toBe("Boa tarde, Dona Sintética.");
});
