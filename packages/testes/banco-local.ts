/**
 * Suítes e scripts locais só falam com um banco nesta máquina. O endereço é desmontado
 * aqui, e quem conecta usa as partes: passar o texto ao driver deixaria `?host=` e
 * variáveis de ambiente trocarem o destino depois da conferência.
 */
export interface BancoLocal {
  host: "127.0.0.1" | "localhost" | "::1";
  porta: number;
  usuario: string;
  senha: string;
  banco: string;
}

const LOCAIS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function exigirBancoLocal(endereco: string): BancoLocal {
  const url = URL.canParse(endereco) ? new URL(endereco) : null;
  if (
    !url ||
    !/^postgres(ql)?:$/.test(url.protocol) ||
    !LOCAIS.has(url.hostname) ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    // Sem repetir o endereço: ele pode trazer senha.
    throw new Error("Recusado: o endereço do banco não é local. Suítes só usam banco local.");
  }
  return {
    host: url.hostname.replace(/^\[|\]$/g, "") as BancoLocal["host"],
    porta: Number(url.port || 5432),
    usuario: decodeURIComponent(url.username),
    senha: decodeURIComponent(url.password),
    banco: decodeURIComponent(url.pathname.slice(1)) || "postgres",
  };
}
