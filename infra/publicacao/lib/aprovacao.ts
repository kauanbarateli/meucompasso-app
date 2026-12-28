/**
 * A regra de aprovar, pura: quem chama lê os fatos e passa. `publicar`, `voltar` e `consertar`
 * aprovam por ela, e `liberar` julga por ela o que está no ar.
 */
export interface Fatos {
  versao: string;
  /** A hospedagem diz que uma troca está acontecendo. */
  emAndamento: boolean;
  /** Um pedido nosso que ainda pode terminar, já dito em frase. */
  aberto: string | null;
  /** As que um voltar mandou tirar. */
  tiradas: string[];
  /** Este comando já aprovou aqui esta versão, nesta implantação. */
  provaAqui: boolean;
  /** Se está no ar e aprovada no ambiente anterior. `null` no primeiro, que não tem anterior. */
  noAnterior: boolean | null;
  /** A saúde pelo domínio, lida agora e respondida por esta implantação. */
  saudavel: boolean;
}

export interface Motivo {
  causa: "troca" | "pedido" | "tirada" | "prova" | "saude";
  frase: string;
}

/** `null` é pode. */
export function julgar(fatos: Fatos): Motivo | null {
  const { versao, emAndamento, aberto, tiradas, provaAqui, noAnterior, saudavel } = fatos;
  const nao = (causa: Motivo["causa"], frase: string): Motivo => ({ causa, frase });
  // Sem prazo: enquanto a hospedagem diz que está trocando, só gente resolve.
  if (emAndamento) {
    return nao("troca", "há uma troca em andamento na hospedagem: olhe o painel dela");
  }
  if (aberto) return nao("pedido", aberto);
  if (noAnterior === false && !provaAqui) {
    return nao(
      "prova",
      `${versao} não passou no ambiente anterior e esta implantação nunca foi aprovada aqui: ` +
        "rode voltar, ou publique pelo caminho normal, começando por ele, e rode consertar de novo",
    );
  }
  if (!saudavel) return nao("saude", `${versao} não passa na saúde pelo domínio`);
  // Por último: é a única recusa que uma pessoa desfaz, e só se sugere com o resto em ordem.
  if (tiradas.includes(versao)) {
    return nao(
      "tirada",
      `${versao} foi mandada sair do ar e continua nele: rode voltar de novo, ou, se quiser ` +
        `mesmo ficar com ela, consertar com --liberar-versao ${versao}`,
    );
  }
  return null;
}
