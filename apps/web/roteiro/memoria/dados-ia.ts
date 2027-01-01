import { type AjustesDaIa, type FonteNoContrato, fonteDoFormato } from "@app/assistente/contrato";
import { chaveDaFonte } from "@app/assistente/dominio";
import type { Operacao } from "@app/cliente/dados";

export function ajustesDeIaDeProva(configurada: boolean): AjustesDaIa {
  if (!configurada) {
    return {
      status: "indisponivel",
      policy: null,
      provider: null,
      retention: null,
      renews_at: null,
      timezone: "America/Sao_Paulo",
      sources: [],
    };
  }

  return {
    status: "disponivel",
    policy: "prova",
    provider: "Fornecedor de teste",
    retention: "Até 7 dias nesta simulação.",
    renews_at: "2027-01-01T00:00:00.000Z",
    timezone: "America/Sao_Paulo",
    sources: [
      {
        source: { module: "tarefas" },
        label: "Tarefas",
        data: "Títulos, descrições e prazos das tarefas escolhidas.",
        authorized: false,
        available: true,
        permission: null,
      },
      {
        source: { module: "biblioteca" },
        label: "Biblioteca",
        data: "Dados dos livros e dos registros de leitura escolhidos.",
        authorized: false,
        available: true,
        permission: null,
      },
      {
        source: { module: "arquivos" },
        label: "Drive",
        data: "Texto dos arquivos escolhidos, incluindo transcrições de reuniões.",
        authorized: false,
        available: true,
        permission: null,
      },
      {
        source: { connection_id: "01800000-0000-7000-8000-000000000001" },
        label: "Agenda de estudo",
        data: "Título e horário dos eventos escolhidos.",
        authorized: false,
        available: true,
        permission: null,
      },
      {
        source: { connection_id: "01800000-0000-7000-8000-000000000002" },
        label: "Agenda pessoal",
        data: "Título e horário dos eventos escolhidos.",
        authorized: false,
        available: true,
        permission: null,
      },
    ],
  };
}

export function comandoDaIaDeProva(dados: AjustesDaIa, operacao: Operacao): number | null {
  const { command, changes, entity_id: id } = operacao;
  const fonte =
    command === "autorizarFonteDaIa" && changes.source
      ? dados.sources.find(
          ({ source }) =>
            chaveDaFonte(fonteDoFormato(source)) ===
            chaveDaFonte(fonteDoFormato(changes.source?.next as FonteNoContrato)),
        )
      : command === "alterarFonteDaIa"
        ? dados.sources.find(({ permission }) => permission?.id === id)
        : undefined;
  if (!fonte || !dados.policy) return null;
  const enabled = command === "autorizarFonteDaIa" || changes.enabled?.next === true;
  const versao = (fonte.permission?.version ?? 0) + 1;
  fonte.authorized = enabled;
  fonte.permission = { id, version: versao, enabled, policy: dados.policy };
  return versao;
}
