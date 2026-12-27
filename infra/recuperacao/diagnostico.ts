export interface CausaDaFalha {
  tipo: string;
  codigo: string;
}

/** O erro de SQL pode repetir a linha inteira em qualquer campo, inclusive na mensagem. */
export class FalhaDaRecuperacao extends Error {
  readonly code: string;
  readonly passo: string;
  readonly tabela: string | undefined;
  readonly falhaDoTrecho: CausaDaFalha | undefined;

  constructor(passo: string, code: string, tabela?: string, falhaDoTrecho?: CausaDaFalha) {
    const onde = tabela ? ` Tabela ${tabela}.` : "";
    const trecho = falhaDoTrecho
      ? ` Passo do trecho ${falhaDoTrecho.tipo}. Código ${falhaDoTrecho.codigo}.`
      : "";
    super(`Falha de recuperação. Passo ${passo}. Código ${code}.${onde}${trecho}`);
    this.code = code;
    this.passo = passo;
    this.tabela = tabela;
    this.falhaDoTrecho = falhaDoTrecho;
  }
}

export function diagnosticarBanco(erro: unknown, passo: string, tabela?: string): unknown {
  if (erro instanceof FalhaDaRecuperacao) return erro;
  if (erro && typeof erro === "object" && "code" in erro) {
    const code = erro.code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) {
      return new FalhaDaRecuperacao(passo, code, tabela);
    }
  }
  return erro;
}

export class FaltaPermissaoNaOrigem extends FalhaDaRecuperacao {
  constructor(passo = "ler a origem", tabela?: string) {
    super(`${passo} (falta permissão ao papel da cópia)`, "42501", tabela);
  }
}

// As consultas fixas da origem incluem uma junção sem contexto de tabela no erro do driver.
const TABELAS_TECNICAS_DA_ORIGEM = new Map([
  ["stored_versions", "public.stored_versions"],
  ["stored_objects", "public.stored_objects"],
  ["applied", "migrations.applied"],
  ["origin", "recovery.origin"],
  ["state", "recovery.state"],
  ["changes", "recovery.changes"],
  ["tables", "recovery.tables"],
]);

export function diagnosticarLeituraDaOrigem(erro: unknown): unknown {
  const falha = diagnosticarBanco(erro, "ler a origem");
  if (!(falha instanceof FalhaDaRecuperacao) || falha.code !== "42501") return falha;
  if (falha instanceof FaltaPermissaoNaOrigem) return falha;
  const negada =
    erro instanceof Error
      ? /^permission denied for table ([a-z_]+)$/.exec(erro.message)?.[1]
      : undefined;
  const tabela = falha.tabela ?? (negada && TABELAS_TECNICAS_DA_ORIGEM.get(negada));
  return new FaltaPermissaoNaOrigem(falha.passo, tabela);
}
