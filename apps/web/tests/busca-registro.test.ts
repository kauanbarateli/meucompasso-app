/** O Cofre é recusado no registro da busca, na montagem (MC23-01). */
import { criarBuscaNoServidor } from "@app/busca/servidor";
import type { FonteDeBusca, ModuloNoServidor } from "@app/servidor/modulo";
import { expect, it } from "vitest";
import { MODULOS } from "../servidor/montagem.ts";

const fonte = (tipo: string): FonteDeBusca => ({
  soNoAplicativo: true,
  tipo,
  grupo: "Qualquer",
  ordem: 9,
  destino: { tela: "/cofre", parametro: "item" },
  ler: async () => [],
  listar: async () => [],
});
const ids = { novo: () => "00000000-0000-4000-8000-000000000001" as never };
const registrar = (de: string, tipo: string) => () =>
  criarBuscaNoServidor({
    ids,
    modulos: MODULOS.map(
      (modulo): ModuloNoServidor =>
        modulo.id === de ? { ...modulo, busca: { fontes: [fonte(tipo)] } } : modulo,
    ),
  });

it("o Cofre não se registra, nem outro módulo registra um registro dele", () => {
  const cofre = MODULOS.find(({ id }) => id === "cofre") as ModuloNoServidor;
  const tipos = [...new Set(Object.values(cofre.comandos).map(({ entidade }) => entidade.tipo))];
  expect(registrar("cofre", "qualquer")).toThrow("O Cofre não se registra na busca.");
  for (const tipo of ["cofre", ...tipos]) {
    expect(registrar("biblioteca", tipo), tipo).toThrow("O Cofre não se registra na busca.");
  }
});

// `lancamento` e `fala_reuniao` têm busca própria: não ganham trabalho na fila (MC20).
it("a busca acompanha só o que os módulos declaram", () => {
  const busca = (MODULOS as readonly ModuloNoServidor[]).find(({ id }) => id === "busca");
  expect(busca?.acompanha).toEqual(["tarefa", "nota", "projeto", "obra", "curso", "itemDoDrive"]);
});

it("as áreas pesquisáveis existentes declaram as fontes e Cofre e ClickUp ficam fora", () => {
  const modulos = MODULOS as readonly ModuloNoServidor[];
  for (const [modulo, tipo] of [
    ["arquivos", "arquivo"],
    ["reunioes", "fala_reuniao"],
    ["biblioteca", "obra"],
    ["estudos", "curso"],
    ["financas", "lancamento"],
  ]) {
    expect(
      modulos
        .find((item) => item.id === modulo)
        ?.busca?.fontes?.some((fonte) => fonte.tipo === tipo),
    ).toBe(true);
  }
  for (const modulo of ["cofre", "clickup"])
    expect(modulos.find((item) => item.id === modulo)?.busca?.fontes ?? []).toEqual([]);
});

it("declara para cada tipo novo a fonte ou o motivo de ficar fora", () => {
  const modulos = MODULOS as readonly ModuloNoServidor[];
  for (const [modulo, tipo] of [
    ["reunioes", "sugestaoDeTarefa"],
    ["estudos", "plano_de_estudos"],
    ["estudos", "sessao_de_estudos"],
    ["financas", "extrato_ofx"],
    ["financas", "lote_extrato"],
    ["conexoes", "arquivo_google"],
  ]) {
    const busca = modulos.find((item) => item.id === modulo)?.busca;
    const fonte = busca?.fontes?.some((item) => item.tipo === tipo) ?? false;
    const recusa = busca?.recusados?.find((item) => item.tipo === tipo);
    expect(Number(fonte) + Number(Boolean(recusa)), `${modulo}/${tipo}`).toBe(1);
    if (recusa) expect(recusa.motivo.trim()).not.toBe("");
  }
  expect(modulos.find((item) => item.id === "conexoes")?.busca?.recusados).toContainEqual(
    expect.objectContaining({ tipo: "arquivo_google", nome: "Arquivos do Google Drive" }),
  );
  expect(registrar("biblioteca", "sugestaoDeTarefa")).toThrow("Tipo recusado registrado na busca");
});
