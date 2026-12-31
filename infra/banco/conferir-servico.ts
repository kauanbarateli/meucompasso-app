/**
 * Confere o serviço do app de teste como o app o usaria: entra, lê o painel e, com `--gravar`,
 * cria uma tarefa. Sai com 1 e uma linha dizendo o que falhou. Quem grava é sempre chamado sobre
 * uma cópia descartável do banco.
 *
 *   node conferir-servico.ts <origem> <conta.json> <versão do app> [--gravar]
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

const [origem = "", arquivoDaConta = "", versao = "", gravar] = process.argv.slice(2);
const conta = JSON.parse(readFileSync(arquivoDaConta, "utf8")) as { email: string; senha: string };
const versoes = { "x-app-version": versao, "x-app-contract": "1" };

async function pedir(caminho: string, pedido: RequestInit) {
  const resposta = await fetch(`${origem}${caminho}`, {
    ...pedido,
    signal: AbortSignal.timeout(15_000),
  });
  const texto = await resposta.text();
  if (resposta.status !== 200) throw new Error(`${caminho} respondeu ${resposta.status}.`);
  return { corpo: JSON.parse(texto), cabecalhos: resposta.headers };
}

/** Identificador no formato que o contrato pede: o tempo na frente, o resto aleatório. */
function novoId() {
  const acaso = randomBytes(10).toString("hex");
  const tudo = `${Date.now().toString(16).padStart(12, "0")}7${acaso.slice(0, 3)}8${acaso.slice(3, 18)}`;
  return tudo.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, "$1-$2-$3-$4-$5");
}

async function conferir() {
  const entrada = await pedir("/api/entrar", {
    method: "POST",
    headers: { ...versoes, origin: origem, "content-type": "application/json" },
    body: JSON.stringify({ email: conta.email, senha: conta.senha }),
  });
  const sessao = {
    ...versoes,
    origin: origem,
    cookie: entrada.cabecalhos
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; "),
    "x-app-account": String(entrada.corpo.data.conta),
  };
  const painel = await pedir("/api/v1/consultas/tarefasDeHoje", { headers: sessao });
  if (!Array.isArray(painel.corpo.data?.tarefas)) throw new Error("A leitura não trouxe o painel.");
  if (gravar !== "--gravar") return;

  const agora = new Date().toISOString();
  const { corpo } = await pedir("/api/v1/comandos", {
    method: "POST",
    headers: { ...sessao, "content-type": "application/json" },
    body: JSON.stringify({
      contract: "sync/v1",
      command: "criarTarefa",
      operation_id: novoId(),
      entity_id: novoId(),
      observed_version: null,
      after: null,
      changes: {
        title: { next: "Conferência da atualização" },
        description: { next: "" },
        due_on: { next: null },
      },
      created_at: agora,
    }),
  });
  // O serviço responde 200 também quando recusa: quem diz é o recibo.
  if (corpo.receipt?.result !== "applied") throw new Error("A gravação não foi aplicada.");
}

try {
  await conferir();
} catch (erro) {
  console.error(`Conferência em ${origem}: ${(erro as Error).message}`);
  process.exitCode = 1;
}
