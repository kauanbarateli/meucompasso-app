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

// O registro inclui também conectores que o site não oferece. Só entram as funções
// disponíveis sem esses serviços, na ordem em que a pessoa as encontra na página.
const areas = [
  ["agenda", "Agenda", "calendario", "Marque compromissos e reserve tempo na semana."],
  ["financas", "Finanças", "carteira", "Confira o saldo, as contas a pagar e o orçamento do mês."],
  ["estudos", "Estudos", "capelo", "Organize as matérias e marque as aulas concluídas."],
  ["biblioteca", "Biblioteca", "biblioteca", "Guarde a página em que parou e o tempo de leitura."],
  ["notas", "Notas", "arquivo", "Separe as notas por caderno ou faça uma anotação rápida."],
  ["captura", "Capturas", "mais", "Anote uma ideia agora e decida depois onde guardá-la."],
  ["busca", "Busca", "busca", "Encontre registros pelo que você escreveu."],
  ["avisos", "Avisos", "sino", "Confira os lembretes pelo sino do aplicativo."],
] as const;

export function prepararConteudo(modulos: readonly string[], fontes: Recursos) {
  const tem = (id: string) => modulos.includes(id);
  const painel = tem("painel");
  const panorama =
    painel && ["tarefas", "habitos", "projetos", "financas", "biblioteca"].every(tem);
  const item = (texto: string, href: string | null) => (href ? [{ texto, href }] : []);
  const { download } = fontes;
  const pacote =
    download?.href?.trim() &&
    download.versao?.trim() &&
    download.tamanho?.trim() &&
    download.minimo?.trim()
      ? download
      : null;
  return {
    painel,
    panorama,
    tarefas: tem("tarefas"),
    habitos: tem("habitos"),
    projetos: tem("projetos"),
    areas: areas.filter(([id]) => tem(id)),
    frase: mostraFraseAmpla(modulos),
    descricao: panorama
      ? "As tarefas de hoje, os hábitos, os projetos e as contas a pagar aparecem juntos no Painel."
      : descricaoDeHoje(modulos),
    acoes: [...item("Entrar", fontes.entrada), ...item("Criar conta", fontes.cadastro)],
    links: [
      ...item("Privacidade", fontes.privacidade),
      ...item("Termos", fontes.termos),
      ...item("Suporte", fontes.suporte),
      ...item("Situação do serviço", fontes.situacao),
    ],
    privacidade: fontes.privacidade,
    download: pacote,
  };
}
