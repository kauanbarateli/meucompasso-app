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

const { webkit } = globalThis as typeof globalThis & {
  webkit?: { messageHandlers?: { temaDaJanela?: CanalDeTema } };
};
const canal = webkit?.messageHandlers?.temaDaJanela;
if (canal) {
  const raiz = document.documentElement;
  const avisar = criarAvisoDeTema(canal);
  const ler = () => avisar(raiz.dataset.mcTheme);
  new MutationObserver(ler).observe(raiz, { attributes: true, attributeFilter: ["data-mc-theme"] });
  ler();
}
