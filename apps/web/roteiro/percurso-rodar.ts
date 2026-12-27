import { stripVTControlCharacters } from "node:util";
import { diaCivil, somarDias } from "@app/base/tempo";
import type { Page } from "@playwright/test";
import type { QuadroDoPercurso } from "./percurso-dos-quadros.ts";

/** Datas dos dados sintéticos seguem o dia civil devolvido pelo serviço para a conta. */
export function diaDoServico(resposta: unknown, deslocamento = 0): string {
  if (
    typeof resposta !== "object" ||
    resposta === null ||
    !("data" in resposta) ||
    typeof resposta.data !== "object" ||
    resposta.data === null ||
    !("hoje" in resposta.data) ||
    typeof resposta.data.hoje !== "string"
  )
    throw new Error("A consulta de tarefas não devolveu o dia do serviço.");
  return somarDias(diaCivil(resposta.data.hoje), deslocamento);
}

/** Pergunta o dia ao serviço, pela conta que a própria página está usando. */
export async function lerDiaDoServico(page: Page, conta: string, deslocamento = 0) {
  const resposta = await page.request.get("/api/v1/consultas/tarefasDeHoje", {
    headers: { "x-app-account": conta },
    timeout: 10_000,
  });
  if (!resposta.ok()) throw new Error(`Consultar dia do serviço: HTTP ${resposta.status()}.`);
  return diaDoServico(await resposta.json(), deslocamento);
}

/** Preserva os detalhes de asserções e oculta endereços ou credenciais. */
export function motivoDaFalha(erro: unknown): string {
  const texto = erro instanceof Error ? erro.message : String(erro);
  const linhas = stripVTControlCharacters(texto)
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
  const primeiro = linhas[0] ?? "Falha sem descrição";
  const localizador = linhas.find((item) =>
    /^(?:Locator:|[-•]\s*waiting for\b|waiting for\b)/i.test(item),
  );
  const resumo =
    localizador && localizador !== primeiro
      ? `${primeiro.slice(0, 95)} · ${localizador.slice(0, 100)}`
      : primeiro;
  const detalhes = linhas.filter((item) =>
    /^(?:Expected(?:\s+[^:]*)?:|Received(?:\s+[^:]*)?:|Error:)/i.test(item),
  );
  const completo = detalhes.length
    ? [...new Set([primeiro, ...(localizador ? [localizador] : []), ...detalhes])].join("\n")
    : resumo;
  const seguro = completo
    .replace(/https?:\/\/[^\s)]+/gi, "[endereço]")
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[e-mail]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [oculto]")
    .trim();
  return detalhes.length ? seguro : seguro.slice(0, 200);
}

/** Resposta do simulador para diagnóstico, sem credenciais ou endereços. */
export function corpoSintetico(texto: string): string {
  try {
    const corpo: unknown = JSON.parse(texto);
    return (
      JSON.stringify(corpo, (chave, valor: unknown) => {
        if (
          /senha|password|secret|authorization|token|credential|signature|assinatura|^code$|chave|email|envelope|verifier|cookie/i.test(
            chave,
          )
        )
          return "[oculto]";
        if (typeof valor === "string")
          return valor
            .replace(/https?:\/\/[^\s)]+/gi, "[endereço]")
            .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[e-mail]")
            .replace(/\bBearer\s+\S+/gi, "Bearer [oculto]");
        return valor;
      }) ?? "[corpo vazio]"
    );
  } catch {
    if (/^\s*</.test(texto)) return "[corpo HTML omitido]";
    return (
      texto
        .replace(/https?:\/\/[^\s)]+/gi, "[endereço]")
        .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[e-mail]")
        .replace(/\bBearer\s+\S+/gi, "Bearer [oculto]") || "[corpo vazio]"
    );
  }
}

/** Referência para comparar cada captura ao quadro correspondente. */
export function referenciaDoQuadro(no: string) {
  return {
    no,
    figma: `https://www.figma.com/design/Xhio8PBMG0erbVpOVwTI1d/?node-id=${encodeURIComponent(no)}`,
  };
}

/** Uma tentativa de foto não impede as próximas variantes. */
export async function tentarFotografia(
  executar: () => Promise<void>,
  registrar: (motivo: string) => void,
) {
  try {
    await executar();
  } catch (erro) {
    registrar(motivoDaFalha(erro));
  }
}

/** A falha de um quadro ou da sua limpeza não interrompe o próximo. */
export async function executarQuadro(
  executar: () => Promise<void>,
  limpar: () => Promise<void>,
  registrar: (fase: "quadro" | "limpeza", motivo: string) => void,
) {
  try {
    await executar();
  } catch (erro) {
    registrar("quadro", motivoDaFalha(erro));
  } finally {
    try {
      await limpar();
    } catch (erro) {
      registrar("limpeza", motivoDaFalha(erro));
    }
  }
}

/** Preparações que fornecem os registros específicos usados em cada quadro. */
export function dependenciasDoQuadro(quadro: QuadroDoPercurso): string[] {
  const deps = new Set<string>(["conta"]);
  const porAcao: Record<string, string[]> = {
    "primeiro-painel": ["primeira tarefa"],
    painel: ["primeira tarefa"],
    "resumo-tarefas": ["primeira tarefa"],
    tarefas: ["primeira tarefa"],
    avisos: ["finanças"],
    "detalhe-tarefa": ["primeira tarefa"],
    reservar: ["primeira tarefa"],
    "tarefa-concluida": ["tarefas", "projetos"],
    "estudo-projeto": ["projetos"],
    "projeto-aberto": ["projetos"],
    "detalhe-conta": ["finanças"],
    financas: ["finanças"],
    "semana-financas": ["finanças"],
    "valores-ocultos": ["finanças"],
    extrato: ["finanças"],
    agenda: ["agenda"],
    notas: ["notas"],
    "nota-com-tarefa": ["notas", "tarefas"],
    "nota-rapida": ["notas"],
    "drive-reuniao": ["pareamento e transcrição"],
    habitos: ["hábitos"],
    estudos: ["estudos"],
    "novo-plano": ["estudos"],
    "sessao-estudo": ["estudos"],
    biblioteca: ["biblioteca"],
    "registrar-leitura": ["biblioteca"],
    serie: ["biblioteca"],
    filme: ["biblioteca"],
    "nova-nota": ["notas"],
    busca: ["reunião e busca"],
    "resposta-assistente": ["primeira tarefa", "fonte de tarefas para IA"],
    "evento-reuniao": ["pareamento e transcrição"],
  };
  for (const nome of porAcao[quadro.acao] ?? []) deps.add(nome);
  if (quadro.no === "21-1825") deps.add("vínculo com nota");
  if (quadro.no === "21-2138") deps.add("vínculo com curso");
  if (
    [
      "6-53",
      "6-229",
      "12-32",
      "6-165",
      "22-2528",
      "21-6501",
      "21-6681",
      "21-6965",
      "21-6565",
      "21-6579",
      "21-6593",
    ].includes(quadro.no)
  )
    deps.add("conexões");
  if (["21-6607", "21-4896", "21-6893", "21-6918"].includes(quadro.no))
    deps.add("pareamento e transcrição");
  if (["21-6893", "21-6918"].includes(quadro.no)) deps.add("reunião e busca");
  if (["21-5575", "21-5250", "21-6939", "21-6621"].includes(quadro.no)) deps.add("Cofre");
  return [...deps];
}
