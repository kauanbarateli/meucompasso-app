import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PREFIXO = "exportacao-lg01-";
const ativas = new Set<string>();

// Pastas de versões anteriores não identificam o processo que as criou.
const IDADE_MINIMA_MS = 24 * 60 * 60 * 1000;

function processoExiste(pid: number) {
  if (!Number.isSafeInteger(pid) || pid > 2 ** 31 - 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (erro) {
    return (erro as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

async function limparPastasAntigas(raiz: string) {
  const corte = Date.now() - IDADE_MINIMA_MS;
  for (const entrada of await readdir(raiz, { withFileTypes: true })) {
    const nome = /^exportacao-lg01-(?:([1-9]\d*)-)?[a-zA-Z0-9]{6}$/.exec(entrada.name);
    if (!entrada.isDirectory() || !nome) continue;
    const pasta = join(raiz, entrada.name);
    if (ativas.has(pasta)) continue;
    const atributos = await lstat(pasta).catch(() => null);
    if (!atributos?.isDirectory() || atributos.uid !== process.getuid?.()) continue;
    const pid = nome[1] ? Number(nome[1]) : null;
    if (pid === null || pid === process.pid) {
      if (atributos.mtimeMs > corte) continue;
    } else if (processoExiste(pid)) continue;
    await rm(pasta, { recursive: true, force: true });
  }
}

function raizDoServico() {
  const servico = createHash("sha256").update(process.cwd()).digest("hex").slice(0, 16);
  return join(tmpdir(), `exportacao-${servico}`);
}

export async function abrirPastaDaExportacao(raiz = raizDoServico()) {
  await mkdir(raiz, { mode: 0o700, recursive: true });
  const atributos = await lstat(raiz);
  if (!atributos.isDirectory() || atributos.uid !== process.getuid?.() || atributos.mode & 0o077)
    throw new Error("Diretório temporário da exportação sem proteção.");
  await limparPastasAntigas(raiz);
  return mkdtemp(join(raiz, `${PREFIXO}${process.pid}-`));
}

export async function comPastaDaExportacao<T>(
  usar: (pasta: string) => Promise<T>,
  raiz = raizDoServico(),
) {
  const pasta = await abrirPastaDaExportacao(raiz);
  ativas.add(pasta);
  try {
    return await usar(pasta);
  } finally {
    try {
      await rm(pasta, { recursive: true, force: true });
    } finally {
      ativas.delete(pasta);
      await limparPastasAntigas(raiz);
    }
  }
}
