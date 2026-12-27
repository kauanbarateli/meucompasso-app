/** O que `publicar` e `voltar` têm em comum como linha de comando. */
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { type Ambiente, carregarAmbientes, travar } from "../alvo.ts";
import { hospedagemLocal } from "./hospedagem-local.ts";
import { type ContaDaVercel, hospedagemVercel } from "./hospedagem-vercel.ts";
import { semSegredos } from "./redacao.ts";

const RAIZ = fileURLToPath(new URL("../../../", import.meta.url));

/**
 * A conta, lida só do ambiente. O projeto tem de ser o anotado para o alvo: os segredos dele
 * são gravados lá.
 */
function contaDaVercel(ambiente: Ambiente, variaveis: NodeJS.ProcessEnv): ContaDaVercel {
  const exigir = (nome: string) => {
    const valor = variaveis[nome];
    if (!valor) throw new Error(`Recusado: falta a variável de ambiente ${nome}.`);
    if (valor !== valor.trim()) {
      throw new Error(`Recusado: ${nome} tem espaço ou quebra de linha nas pontas.`);
    }
    return valor;
  };
  const token = exigir("VERCEL_TOKEN");
  const organizacao = exigir("VERCEL_ORG_ID");
  const projeto = exigir("VERCEL_PROJECT_ID");
  if (!ambiente.projetoNaVercel) {
    throw new Error(`Recusado: ${ambiente.nome} ainda não tem projeto em infra/ambientes.`);
  }
  if (projeto !== ambiente.projetoNaVercel) {
    throw new Error(`Recusado: o projeto da Vercel não é o de ${ambiente.nome}.`);
  }
  // Os testes apontam para um simulador. O token vai nesse endereço: só nesta máquina.
  const api = variaveis.PUBLICACAO_API_DA_VERCEL ?? "https://api.vercel.com";
  if (variaveis.PUBLICACAO_API_DA_VERCEL && new URL(api).hostname !== "127.0.0.1") {
    throw new Error("Recusado: PUBLICACAO_API_DA_VERCEL só aceita esta máquina.");
  }
  const desvio = variaveis.VERCEL_AUTOMATION_BYPASS_SECRET;
  return { token, organizacao, projeto, api, ...(desvio ? { desvio } : {}) };
}

/** `confirmaVersao`: só `consertar` aceita a confirmação explícita de uma versão. */
export function preparar(argumentos: string[], { confirmaVersao = false } = {}) {
  const { values } = parseArgs({
    args: argumentos,
    options: {
      alvo: { type: "string" },
      confirmar: { type: "string" },
      versao: { type: "string", default: "HEAD" },
      hospedagem: { type: "string" },
      repositorio: { type: "string", default: RAIZ },
      ambientes: { type: "string", default: join(RAIZ, "infra/ambientes") },
      estado: { type: "string" },
      "sem-rede": { type: "boolean", default: false },
      "liberar-versao": { type: "string" },
    },
  });
  if (values["liberar-versao"] !== undefined && !confirmaVersao) {
    throw new Error("Recusado: --liberar-versao é só do consertar.");
  }
  // Antes de ir à tela ou ao registro: o que se colou ali por engano pode ser segredo.
  const liberar = values["liberar-versao"];
  if (liberar !== undefined && !/^[0-9a-f]{12}$/.test(liberar)) {
    throw new Error(
      "Recusado: --liberar-versao pede os 12 caracteres da versão, como o comando os mostra.",
    );
  }
  const ambientes = carregarAmbientes(resolve(values.ambientes));
  const alvo = travar({ pedido: values, ambientes, variaveis: process.env });
  if (values.hospedagem !== "local" && values.hospedagem !== "vercel") {
    throw new Error("Recusado: diga a hospedagem, com --hospedagem local ou vercel.");
  }
  const conta = values.hospedagem === "vercel" ? contaDaVercel(alvo.ambiente, process.env) : null;

  const repositorio = resolve(values.repositorio);
  const copiaDe = createHash("sha256").update(repositorio).digest("hex").slice(0, 8);
  const estado = resolve(values.estado ?? join(tmpdir(), `publicacao-${copiaDe}`));
  mkdirSync(join(estado, "copias"), { recursive: true });

  const hospedagemDe = (nome: string) => {
    const ambiente = ambientes.get(nome);
    if (!ambiente) throw new Error(`Recusado: não existe o ambiente ${nome}.`);
    const { origem } = ambiente;
    // De outro ambiente só se pergunta se a versão tem aprovação, lida no projeto dele.
    if (conta) {
      const projeto = ambiente.projetoNaVercel;
      if (!projeto) throw new Error(`Recusado: ${nome} ainda não tem projeto em infra/ambientes.`);
      return hospedagemVercel({ origem, conta: { ...conta, projeto } });
    }
    return hospedagemLocal({ pasta: join(estado, nome), origem });
  };

  /** Uma linha por publicação e retorno: versão, resultado e duração. */
  const registrar = ({ versao, ...resto }: { versao: string } & Record<string, unknown>) => {
    // Só commit entra no registro. Vazia é o retorno que falhou antes de saber a versão.
    const conhecida = /^([0-9a-f]{12})?$/.test(versao) ? versao : "versão inválida";
    const linha = { quando: new Date().toISOString(), alvo: alvo.ambiente.nome, ...resto };
    appendFileSync(
      join(estado, "registro.jsonl"),
      `${JSON.stringify({ ...linha, versao: conhecida })}\n`,
    );
  };

  return {
    alvo,
    versao: values.versao,
    liberarVersao: values["liberar-versao"],
    repositorio,
    estado,
    semRede: values["sem-rede"],
    hospedagemDe,
    registrar,
    dizer: (linha: string) => console.log(semSegredos(linha, process.env)),
  };
}

/** Erro de comando sai sem pilha e sem segredo. */
export async function executar(principal: () => Promise<void>) {
  try {
    await principal();
  } catch (erro) {
    const texto = erro instanceof Error ? erro.message : String(erro);
    console.error(semSegredos(texto, process.env));
    process.exitCode = 1;
  }
}
