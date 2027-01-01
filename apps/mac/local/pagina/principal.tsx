import "../../pacote/tema-da-janela.ts";
import { flushSync } from "react-dom";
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
  // A primeira consulta começa já na montagem. A leitura e os próximos desenhos
  // continuam assíncronos.
  flushSync(() => app.render(<TelaLocal dados={dados} />));
}
