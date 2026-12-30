/** Nomes que só existem na própria máquina. */
const EM_CASA = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function emCasa(origem: string | undefined): boolean {
  const endereco = origem && URL.canParse(origem) ? new URL(origem) : null;
  // A origem inteira, e não um pedaço dela: `localhost.exemplo.com` não é a casa.
  return (
    endereco !== null &&
    endereco.origin === origem &&
    /^https?:$/.test(endereco.protocol) &&
    EM_CASA.has(endereco.hostname)
  );
}

/** O endereço de um Postgres nesta máquina, sem parâmetro que troque o destino depois. */
export function bancoEmCasa(endereco: string | undefined): boolean {
  const banco = endereco && URL.canParse(endereco) ? new URL(endereco) : null;
  return (
    banco !== null &&
    /^postgres(ql)?:$/.test(banco.protocol) &&
    EM_CASA.has(banco.hostname) &&
    banco.search === "" &&
    banco.hash === ""
  );
}
