/**
 * O passo da volta a uma cópia que reaplica as exclusões anotadas fora do banco. Roda sobre a base
 * restaurada, antes de ela passar a valer: `node infra/uso/volta.ts <pasta do ambiente>`. Com
 * `--conferir` antes da pasta, só lê o registro: é o que abre o bloco de volta, com tudo no ar.
 *
 * - **Ameaça:** a cópia é de antes da exclusão, e voltar a ela devolveria a conta apagada.
 * - **Limite:** só o que o ambiente anota no arquivo. Os bytes dos arquivos saem depois, pela fila
 *   de remoção do banco, como na exclusão normal.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { refazerIndiceDaBusca } from "../recuperacao/busca.ts";
import { type Exclusao, exigirSoIdentificadores, reaplicar } from "../recuperacao/exclusoes.ts";
import { ARQUIVO_DAS_EXCLUSOES, BASE, PORTA_DO_BANCO } from "./regras.ts";
import { senhaDe } from "./senha.ts";

/** A mensagem vai à tela: leva o número da linha, e nunca o que está nela. */
class RegistroIlegivel extends Error {
  constructor(linha: number, caminho: string) {
    super(`Não entendi a linha ${linha} de ${caminho}, e a volta não segue sem ler o registro inteiro.
1. Guarde uma cópia do arquivo.
2. Se são duas anotações emendadas na linha, separe-as em duas. Se só sobrou um pedaço, tire-o sabendo que uma conta, reunião ou conversa apagada pode voltar.
3. Se o bloco já tinha criado a base app_volta ou a pasta arquivos.volta, remova a base e mova a pasta antes de repetir (infra/uso/README.md).
Para desistir da volta e religar a versão atual: pnpm uso:subir.`);
  }
}

/** Sem arquivo, nada foi excluído. Uma linha ilegível para tudo: ela pode ser uma exclusão. */
function lerRegistro(caminho: string): Exclusao[] {
  let texto: string;
  try {
    texto = readFileSync(caminho, "utf8");
  } catch (erro) {
    if ((erro as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw erro;
  }
  return texto.split("\n").flatMap((linha, indice) => {
    if (!linha) return [];
    try {
      const { quando: _, ...exclusao } = JSON.parse(linha);
      exigirSoIdentificadores(exclusao);
      return [exclusao as Exclusao];
    } catch {
      // A causa repetiria um trecho da linha.
      throw new RegistroIlegivel(indice + 1, caminho);
    }
  });
}

/** Quantas exclusões tiveram o que apagar. A conexão é de superusuário. */
export async function reaplicarNaVolta(conexao: pg.Client, arquivo: string, agora = new Date()) {
  const { reaplicadas } = await reaplicar(conexao, lerRegistro(arquivo));
  const busca = await conexao.query<{ existe: string | null }>(
    "SELECT to_regclass('public.search_entries')::text AS existe",
  );
  // O que a reaplicação apagou por fora dos comandos ainda está nas palavras do índice.
  if (reaplicadas && busca.rows[0]?.existe) await refazerIndiceDaBusca(conexao, agora);
  return reaplicadas;
}

/** A reaplicação sobre a base restaurada, como superusuário. */
async function reaplicarNaBaseRestaurada(pasta: string) {
  const senha = senhaDe(pasta, "postgres");
  const conexao = new pg.Client({
    host: "127.0.0.1",
    port: PORTA_DO_BANCO,
    database: `${BASE}_volta`,
    user: "postgres",
    ...(senha && { password: senha }),
  });
  await conexao.connect();
  try {
    const reaplicadas = await reaplicarNaVolta(conexao, join(pasta, ARQUIVO_DAS_EXCLUSOES));
    console.log(`Exclusões reaplicadas na cópia: ${reaplicadas}.`);
  } finally {
    await conexao.end();
  }
}

if (import.meta.main) {
  const conferindo = process.argv[2] === "--conferir";
  const pasta = process.argv[conferindo ? 3 : 2];
  if (!pasta) throw new Error("Diga a pasta do ambiente.");
  try {
    if (conferindo) {
      const lidas = lerRegistro(join(pasta, ARQUIVO_DAS_EXCLUSOES)).length;
      console.log(`Registro de exclusões legível: ${lidas} anotação(ões).`);
    } else await reaplicarNaBaseRestaurada(pasta);
  } catch (erro) {
    if (!(erro instanceof RegistroIlegivel)) throw erro;
    console.error(erro.message);
    process.exitCode = 1;
  }
}
