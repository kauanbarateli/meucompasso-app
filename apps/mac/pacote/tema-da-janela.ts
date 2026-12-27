type TemaDaJanela = "claro" | "grafite" | "sistema";
type CanalDeTema = { postMessage: (tema: TemaDaJanela) => void };

export function criarAvisoDeTema(canal: CanalDeTema) {
  let ultimo: TemaDaJanela | undefined;
  return (atributo: string | undefined) => {
    const tema = atributo === "claro" || atributo === "grafite" ? atributo : "sistema";
    if (tema !== ultimo) {
      canal.postMessage(tema);
      ultimo = tema;
    }
  };
}

type PreferenciaDaJanela = { theme: TemaDaJanela; transparency: boolean; reduce_motion: boolean };
type CanalDeAparencia = { postMessage: (preferencia: PreferenciaDaJanela) => void };

export function criarAvisoDeAparencia(canal: CanalDeAparencia) {
  let ultima = "";
  return (raiz: HTMLElement) => {
    const atributo = raiz.dataset.mcTheme;
    const escolha: PreferenciaDaJanela = {
      theme: atributo === "claro" || atributo === "grafite" ? atributo : "sistema",
      transparency: !raiz.hasAttribute("data-mc-sem-transparencia"),
      reduce_motion: raiz.hasAttribute("data-mc-reduzir-movimento"),
    };
    const atual = JSON.stringify(escolha);
    if (atual !== ultima) {
      canal.postMessage(escolha);
      ultima = atual;
    }
  };
}

const { webkit } = globalThis as typeof globalThis & {
  webkit?: { messageHandlers?: { temaDaJanela?: CanalDeAparencia } };
};
const canal = webkit?.messageHandlers?.temaDaJanela;
if (canal) {
  const raiz = document.documentElement;
  const avisar = criarAvisoDeAparencia(canal);
  const ler = () => avisar(raiz);
  new MutationObserver(ler).observe(raiz, {
    attributes: true,
    attributeFilter: ["data-mc-theme", "data-mc-sem-transparencia", "data-mc-reduzir-movimento"],
  });
  ler();
}
