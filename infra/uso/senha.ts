/**
 * A senha do Postgres do ambiente de uso, uma por papel que entra no banco. As provas e os andares
 * seguem sem senha.
 *
 * - **Ameaça:** qualquer programa deste computador abrir a porta do banco e ler ou mudar o que a
 *   pessoa guardou.
 * - **Motivo do arquivo (0600), e não do Chaveiro:** o serviço roda como o próprio usuário e
 *   precisa ler sem perguntar. Um item do Chaveiro lido sem diálogo sai para qualquer programa do
 *   mesmo usuário, como o arquivo, e uma prova escreveria no Chaveiro de verdade.
 * - **Limite:** programa do mesmo usuário lê o arquivo e o ambiente do serviço. Quem comanda o
 *   Docker entra por dentro do contêiner, sem senha: é por ali que a cópia e a volta passam.
 */
import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const ARQUIVO_DAS_SENHAS = "senhas-do-banco.json";

/** Um comando dentro do contêiner do banco, como `postgres`. Devolve a saída ou lança. */
export type NoBanco = (comando: string[], entrada?: string) => string;
/** Se o papel entra pela porta com esta senha. */
export type Entra = (papel: string, senha: string) => Promise<boolean>;

function lerSenhas(pasta: string): Record<string, string> {
  const arquivo = join(pasta, ARQUIVO_DAS_SENHAS);
  if (!existsSync(arquivo)) return {};
  chmodSync(arquivo, 0o600);
  let lidas: unknown = null;
  try {
    lidas = JSON.parse(readFileSync(arquivo, "utf8"));
  } catch {
    // O erro do leitor repetiria um pedaço do arquivo, que tem senha: a frase é a de baixo.
  }
  const inteiras =
    typeof lidas === "object" &&
    lidas !== null &&
    !Array.isArray(lidas) &&
    Object.values(lidas).every((senha) => typeof senha === "string");
  if (inteiras) return lidas as Record<string, string>;
  throw new Error(
    `O arquivo das senhas do banco está corrompido: ${arquivo}. Mova-o para outro lugar e rode \`pnpm uso:subir\`.`,
  );
}

/** Vazia enquanto o ambiente não tem senha. */
export const senhaDe = (pasta: string, papel: string): string => lerSenhas(pasta)[papel] ?? "";

/** Nascem na primeira vez e ficam; um papel novo ganha a dele ao lado. */
export function completarSenhas(pasta: string, papeis: readonly string[]): Record<string, string> {
  const senhas = lerSenhas(pasta);
  const faltam = papeis.filter((papel) => !senhas[papel]);
  if (faltam.length === 0) return senhas;
  for (const papel of faltam) senhas[papel] = randomBytes(32).toString("hex");
  mkdirSync(pasta, { recursive: true, mode: 0o700 });
  const arquivo = join(pasta, ARQUIVO_DAS_SENHAS);
  // De uma vez: um corte no meio não leva as que já valiam.
  writeFileSync(`${arquivo}.novo`, JSON.stringify(senhas), { mode: 0o600 });
  renameSync(`${arquivo}.novo`, arquivo);
  return senhas;
}

/** O que o Postgres guarda no lugar da senha: o comando que o banco recebe nunca a leva. */
export function verificadorScram(senha: string, sal = randomBytes(16)): string {
  const salgada = pbkdf2Sync(senha, sal, 4096, 32, "sha256");
  const chave = (rotulo: string) => createHmac("sha256", salgada).update(rotulo).digest();
  const guardada = createHash("sha256").update(chave("Client Key")).digest("base64");
  return `SCRAM-SHA-256$4096:${sal.toString("base64")}$${guardada}:${chave("Server Key").toString("base64")}`;
}

const CONFIA = /^([ \t]*host\S*[ \t].*[ \t])trust([ \t]*)$/gm;
/** Se alguma regra de rede do `pg_hba.conf` ainda deixa entrar sem senha. */
export const confiaPelaRede = (hba: string) => hba.search(CONFIA) !== -1;
/** Só as regras de rede mudam: a do soquete, dentro do contêiner, fica. */
export const exigirSenhaNaRede = (hba: string) => hba.replace(CONFIA, "$1scram-sha-256$2");

const psql = (noBanco: NoBanco, sql: string, base = "postgres") =>
  noBanco(
    `psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d ${base} --single-transaction -f -`.split(" "),
    sql,
  ).trim();

const caminhoDoHba = (noBanco: NoBanco) => psql(noBanco, "SHOW hba_file");
export const lerHba = (noBanco: NoBanco) => noBanco(["cat", caminhoDoHba(noBanco)]);

/**
 * Só troca o arquivo se o texto chegou inteiro: com o comando morto antes, o processo de dentro
 * gravaria um `pg_hba.conf` vazio, e o banco não subiria mais.
 */
export const ESCREVER_INTEIRO =
  'cat > "$1.novo" && test "$(wc -c < "$1.novo")" -eq "$2" && chmod 600 "$1.novo" && mv "$1.novo" "$1"';

export const recarregar = (noBanco: NoBanco) => void psql(noBanco, "SELECT pg_reload_conf()");

function trocarHba(noBanco: NoBanco, texto: string) {
  const caminho = caminhoDoHba(noBanco);
  const tamanho = String(Buffer.byteLength(texto));
  noBanco(["sh", "-c", ESCREVER_INTEIRO, "sh", caminho, tamanho], texto);
  const erros = psql(noBanco, "SELECT count(*) FROM pg_hba_file_rules WHERE error IS NOT NULL");
  if (erros !== "0") throw new Error("o pg_hba.conf novo não foi entendido");
  recarregar(noBanco);
}

/** Dá a cada papel que entra no banco a senha do arquivo. Devolve os papéis. */
export function aplicarSenhas(pasta: string, noBanco: NoBanco): string[] {
  const papeis = psql(
    noBanco,
    "SELECT rolname FROM pg_roles WHERE rolcanlogin AND rolname !~ '^pg_' ORDER BY rolname",
  ).split("\n");
  // No arquivo antes de no banco: nunca há senha valendo que ninguém saiba.
  const senhas = completarSenhas(pasta, papeis);
  const comandos = papeis.map(
    (papel) =>
      `ALTER ROLE "${papel.replaceAll('"', '""')}" PASSWORD '${verificadorScram(senhas[papel] ?? "")}';`,
  );
  // A mesma trava das migrações: a senha não muda enquanto outro comando migra.
  const existe = psql(noBanco, "SELECT 1 FROM pg_database WHERE datname = 'app'") === "1";
  // Com prazo: migração presa noutro comando não segura este para sempre.
  comandos.unshift(
    "SET LOCAL lock_timeout = '60s';",
    "SELECT pg_advisory_xact_lock(hashtext('migracoes'));",
  );
  psql(noBanco, comandos.join("\n"), existe ? "app" : "postgres");
  return papeis;
}

async function conferir(pasta: string, papeis: string[], entra: Entra) {
  for (const papel of papeis) {
    if (await entra(papel, "")) throw new Error(`${papel} ainda entra sem senha`);
    if (await entra(papel, "errada")) throw new Error(`${papel} ainda entra com senha errada`);
    if (!(await entra(papel, senhaDe(pasta, papel)))) {
      throw new Error(`${papel} não entra com a própria senha`);
    }
  }
}

/**
 * Converte o banco no lugar. Enquanto a rede confia, a senha enviada é ignorada: um corte em
 * qualquer passo deixa um banco em que o serviço entra. Se a conferência falhar, o `pg_hba.conf`
 * anterior volta e o erro diz por quê.
 */
export async function ligarSenha({
  pasta,
  noBanco,
  entra,
  esperar = () => new Promise<void>((pronto) => setTimeout(pronto, 500)),
}: {
  pasta: string;
  noBanco: NoBanco;
  entra: Entra;
  esperar?: () => Promise<void>;
}): Promise<void> {
  const papeis = aplicarSenhas(pasta, noBanco);
  const antes = lerHba(noBanco);
  try {
    if (confiaPelaRede(antes)) {
      const caminho = caminhoDoHba(noBanco);
      // Fica ao lado para quem precisar voltar a uma versão de antes da senha.
      noBanco(["cp", "-p", caminho, `${caminho}.sem-senha`]);
      trocarHba(noBanco, exigirSenhaNaRede(antes));
    } else {
      // O arquivo já fechado pode não ter sido relido, se o comando anterior foi cortado.
      recarregar(noBanco);
    }
    // O servidor relê as regras logo depois do aviso, e não no mesmo instante.
    for (let vez = 1; ; vez += 1) {
      try {
        return await conferir(pasta, papeis, entra);
      } catch (erro) {
        if (vez === 10) throw erro;
        await esperar();
      }
    }
  } catch (erro) {
    if (confiaPelaRede(antes)) trocarHba(noBanco, antes);
    throw erro;
  }
}
