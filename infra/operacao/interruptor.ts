/**
 * `pnpm interruptor listar | desligar | ligar` (ADR 0076). Escreve no papel de operação:
 * só acrescenta linha, e o serviço passa a obedecer em menos de um minuto, sem publicar.
 *
 * Sem `BANCO_OPERACAO_URL`, fala com o banco local desta cópia.
 */
import { existsSync, readdirSync } from "node:fs";
import { parseArgs } from "node:util";
import pg from "pg";
import { CONECTORES } from "../../packages/servidor/interruptores.ts";
import { conteiner } from "../banco/conteiner.ts";

const USO = `Use:
  interruptor listar
  interruptor desligar <module|connector> <alvo> --motivo <motivo> --previsao <data e hora> --quem <apelido> --nota <texto>
  interruptor ligar <module|connector> <alvo> --quem <apelido> --nota <texto>`;

const MOTIVOS = ["defeito", "manutencao", "fornecedor", "seguranca", "cota"];
/** Conta, Painel e cópia dos dados nunca são desligadas por este comando. */
const NUNCA = ["conta", "exportacao", "modulos", "painel"];
/** Fica em `packages/servidor`, e não em `modules/`: as ações confirmadas em outros serviços. */
const DO_SERVICO = ["operacoes"];

export { CONECTORES };

/** Com fuso explícito: uma hora sem fuso mudaria de sentido conforme a máquina de quem digita. */
const INSTANTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** Os módulos que têm lado servidor: são os que respondem a comandos, consultas e trabalhos. */
export function modulosDoRepositorio(pasta = new URL("../../modules/", import.meta.url)) {
  const daPasta = readdirSync(pasta).filter((nome) =>
    existsSync(new URL(`${nome}/servidor.ts`, pasta)),
  );
  return [...daPasta, ...DO_SERVICO].filter((nome) => !NUNCA.includes(nome)).sort();
}

interface Linha {
  kind: string;
  target: string;
  enabled: boolean;
  reason: string | null;
  note: string;
  expected_return_at: Date | null;
  changed_by: string;
  database_user: string;
  changed_at: Date;
}

type Consultar = Pick<pg.Client, "query">;

const duracao = (ms: number) => {
  const minutos = Math.max(0, Math.round(ms / 60_000));
  return minutos < 60 ? `${minutos} min` : `${Math.floor(minutos / 60)} h ${minutos % 60} min`;
};

/** O que está desligado agora, e depois o registro, do mais novo para o mais antigo. */
async function listar(banco: Consultar, escrever: (linha: string) => void, agora: Date) {
  const { rows } = await banco.query<Linha>(
    `SELECT kind, target, enabled, reason, note, expected_return_at, changed_by, database_user,
            changed_at
       FROM operation_switches.changes ORDER BY id`,
  );
  const atual = new Map<string, Linha & { desde: Date }>();
  const registro = rows.map((linha) => {
    const chave = `${linha.kind} ${linha.target}`;
    const anterior = atual.get(chave);
    const desligadoDesde = anterior && !anterior.enabled ? anterior.desde : null;
    atual.set(chave, { ...linha, desde: desligadoDesde ?? linha.changed_at });
    const quanto =
      linha.enabled && desligadoDesde
        ? ` · ficou desligado ${duracao(linha.changed_at.getTime() - desligadoDesde.getTime())}`
        : "";
    return [
      linha.changed_at.toISOString(),
      `${linha.changed_by} (${linha.database_user})`,
      `${linha.enabled ? "ligou" : "desligou"} ${chave}`,
      linha.reason ?? "",
      linha.expected_return_at ? `volta ${linha.expected_return_at.toISOString()}` : "",
      linha.note,
    ]
      .filter(Boolean)
      .join(" · ")
      .concat(quanto);
  });

  const desligados = [...atual].filter(([, linha]) => !linha.enabled);
  escrever(desligados.length ? "Desligados agora:" : "Nada desligado.");
  for (const [chave, linha] of desligados) {
    const vencida = linha.expected_return_at && linha.expected_return_at <= agora;
    escrever(
      `  ${chave} · há ${duracao(agora.getTime() - linha.desde.getTime())} · ${linha.reason} · ` +
        `volta ${linha.expected_return_at?.toISOString()}${vencida ? " · PREVISÃO VENCIDA" : ""}`,
    );
  }
  if (registro.length) escrever("Registro:");
  for (const linha of registro.reverse().slice(0, 30)) escrever(`  ${linha}`);
}

export async function tratarInterruptor(
  banco: Consultar,
  argumentos: string[],
  escrever: (linha: string) => void,
  agora = new Date(),
  modulos = modulosDoRepositorio(),
) {
  const { positionals, values } = parseArgs({
    args: argumentos,
    allowPositionals: true,
    options: {
      motivo: { type: "string" },
      previsao: { type: "string" },
      quem: { type: "string" },
      nota: { type: "string" },
    },
  });
  const [acao, tipo, alvo, sobra] = positionals;
  if (acao === "listar" && !tipo) return listar(banco, escrever, agora);
  if ((acao !== "ligar" && acao !== "desligar") || !tipo || !alvo || sobra) throw new Error(USO);

  // Um nome digitado errado desligaria coisa nenhuma, no meio de um incidente.
  const conhecidos = tipo === "module" ? modulos : tipo === "connector" ? CONECTORES : null;
  if (!conhecidos) throw new Error(USO);
  if (tipo === "module" && NUNCA.includes(alvo)) {
    throw new Error("Conta, Painel e cópia dos dados nunca são desligadas.");
  }
  if (!conhecidos.includes(alvo)) {
    throw new Error(`Alvo desconhecido. Há: ${conhecidos.join(", ")}.`);
  }
  const { quem, nota, motivo, previsao } = values;
  if (!quem || !nota) throw new Error("Diga --quem e --nota: o registro pede quem e por quê.");

  const ligar = acao === "ligar";
  let volta: Date | null = null;
  if (!ligar) {
    if (!motivo || !MOTIVOS.includes(motivo)) {
      throw new Error(`Diga --motivo: ${MOTIVOS.join(", ")}.`);
    }
    if (!previsao || !INSTANTE.test(previsao) || Number.isNaN(Date.parse(previsao))) {
      throw new Error("Diga --previsao com data, hora e fuso, como 2026-01-31T15:00-03:00.");
    }
    volta = new Date(previsao);
    if (volta <= agora) throw new Error("A previsão de volta precisa ser no futuro.");
  }

  await banco.query(
    `INSERT INTO operation_switches.changes
       (kind, target, enabled, reason, note, expected_return_at, changed_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [tipo, alvo, ligar, ligar ? null : motivo, nota, volta, quem],
  );
  escrever(
    `${ligar ? "Ligado" : "Desligado"}: ${tipo} ${alvo}. O serviço obedece em até um minuto.`,
  );
}

if (import.meta.main) {
  const remoto = process.env.BANCO_OPERACAO_URL;
  let configuracao: pg.ClientConfig;
  if (remoto) configuracao = { connectionString: remoto };
  else {
    const endereco = conteiner().endereco();
    if (!endereco) throw new Error("O banco local não está no ar: pnpm banco:subir.");
    const { host, porta, senha } = endereco;
    configuracao = { host, port: porta, user: "postgres", password: senha, database: "app" };
  }
  const banco = new pg.Client(configuracao);
  try {
    await banco.connect();
    // Mesmo com um acesso maior, o comando só faz o que o papel de operação faz.
    await banco.query("SET ROLE app_operator");
    await tratarInterruptor(banco, process.argv.slice(2), (linha) => console.log(linha));
  } catch (erro) {
    // O texto do banco pode repetir valores: daqui sai só o código dele.
    const codigo = (erro as { code?: string }).code;
    process.stderr.write(`${codigo ? `O banco recusou (${codigo}).` : (erro as Error).message}\n`);
    process.exitCode = 1;
  } finally {
    await banco.end();
  }
}
