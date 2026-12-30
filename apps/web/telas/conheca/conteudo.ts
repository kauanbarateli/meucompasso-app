import { descricaoDeHoje, mostraFraseAmpla } from "../frase.ts";

type Download = { href: string; versao: string; tamanho: string; minimo: string };
export type Recursos = {
  entrada: string | null;
  cadastro: string | null;
  privacidade: string | null;
  termos: string | null;
  suporte: string | null;
  situacao: string | null;
  download: Download | null;
};

// Preencha apenas com destinos que já existem: o que é nulo não aparece na página.
export const recursos: Recursos = {
  entrada: "/entrar",
  cadastro: null,
  privacidade: "/privacidade",
  termos: "/termos",
  suporte: "/contato",
  situacao: "/situacao",
  download: null,
};

export function prepararConteudo(modulos: readonly string[], fontes: Recursos) {
  const tarefas = modulos.includes("tarefas");
  const item = (texto: string, href: string | null) => (href ? [{ texto, href }] : []);
  return {
    tarefas,
    frase: mostraFraseAmpla(modulos),
    descricao: descricaoDeHoje(modulos),
    acoes: [...item("Entrar", fontes.entrada), ...item("Criar conta", fontes.cadastro)],
    links: [
      ...item("Privacidade", fontes.privacidade),
      ...item("Termos", fontes.termos),
      ...item("Suporte", fontes.suporte),
      ...item("Situação do serviço", fontes.situacao),
    ],
    download: fontes.download,
  };
}
