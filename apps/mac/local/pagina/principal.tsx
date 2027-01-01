import "../../pacote/tema-da-janela.ts";
import { createRoot } from "react-dom/client";
import { TelaLocal } from "../tela/index.tsx";
import { abrirDadosDoMac } from "./dados.ts";
import "./pagina.css";

performance.mark("t-entry");
const raiz = document.getElementById("app-local");
if (raiz) {
  const observer = new MutationObserver(() => {
    if (!document.querySelector(".tarefas-abrir")) return;
    performance.mark("t-dom");
    observer.disconnect();
  });
  observer.observe(raiz, { childList: true, subtree: true });
  const app = createRoot(raiz);
  const dados = abrirDadosDoMac((falha) => app.render(<TelaLocal falha={falha} />));
  app.render(<TelaLocal dados={dados} />);
}
