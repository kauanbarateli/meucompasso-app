import "../../pacote/tema-da-janela.ts";
import { copiaDoMac } from "@app/cliente/mac";
import { createRoot } from "react-dom/client";
import { TelaLocal } from "../tela/index.tsx";
import { abrirDadosDoMac } from "./dados.ts";
import "./pagina.css";

const raiz = document.getElementById("app-local");
if (raiz) {
  const app = createRoot(raiz);
  const dados = abrirDadosDoMac((falha) => app.render(<TelaLocal falha={falha} />));
  app.render(<TelaLocal dados={dados} copia={copiaDoMac()} />);
}
