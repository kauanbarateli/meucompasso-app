/**
 * Os papéis que as suítes esperam, criados por SQL só na temporária. `dono` é a conexão do
 * papel que o CLI criou ali.
 *
 * Armadilha: o Neon recusa senha já cifrada, então ela vai no texto do comando. Por isso
 * nenhum erro daqui repete o texto, o objeto do erro original nem a senha.
 */
import { randomBytes } from "node:crypto";

export interface Consultavel {
  query(texto: string): Promise<unknown>;
}

/** Letras, números, `-` e `_`: cabe entre aspas no SQL sem escape e passa na regra do Neon. */
export function sortearSenha(): string {
  for (;;) {
    const senha = randomBytes(32).toString("base64url");
    if (
      /[a-z]/.test(senha) &&
      /[A-Z]/.test(senha) &&
      /[0-9]/.test(senha) &&
      !/(.)\1\1/.test(senha)
    ) {
      return senha;
    }
  }
}

async function rodar(conexao: Consultavel, passo: string, texto: string, senha: string) {
  try {
    await conexao.query(texto);
  } catch (erro) {
    const { code, message } = erro as { code?: string; message?: string };
    const motivo = String(message).replaceAll(texto, "[comando]").replaceAll(senha, "[oculto]");
    throw new Error(`${passo} falhou (SQLSTATE ${code ?? "desconhecido"}): ${motivo}`);
  }
}

/**
 * Antes das migrações. `postgres` faz aqui o papel do superusuário do contêiner: administra as
 * bases de teste e é a conexão poderosa que o serviço tem de recusar.
 */
export async function criarPapeisDasSuites(dono: Consultavel, senha: string) {
  const comandos = [
    [
      "criar app_migrator",
      `CREATE ROLE app_migrator LOGIN CREATEROLE BYPASSRLS PASSWORD '${senha}'`,
    ],
    [
      "criar postgres",
      `CREATE ROLE postgres LOGIN CREATEDB CREATEROLE BYPASSRLS PASSWORD '${senha}'`,
    ],
    ["dar app_migrator a postgres", "GRANT app_migrator TO postgres WITH INHERIT TRUE, SET TRUE"],
    ["deixar postgres encerrar conexões", "GRANT pg_signal_backend TO postgres"],
    ["deixar postgres ver as sessões", "GRANT pg_monitor TO postgres"],
  ] as const;
  for (const [passo, texto] of comandos) await rodar(dono, passo, texto, senha);
}

/** Depois das migrações, que criam `app_service` sem senha. `migrador` é o `app_migrator`. */
export async function darSenhaAoServico(migrador: Consultavel, senha: string) {
  const texto = `ALTER ROLE app_service PASSWORD '${senha}'`;
  await rodar(migrador, "dar senha a app_service", texto, senha);
}
