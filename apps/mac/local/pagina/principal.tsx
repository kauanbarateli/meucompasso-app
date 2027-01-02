import "../../pacote/tema-da-janela.ts";
import { ProvedorDeCapaDeLivro } from "@app/biblioteca/interface";
import { copiaDoMac } from "@app/cliente/mac";
import { createRoot } from "react-dom/client";
import { TelaLocal } from "../tela/index.tsx";
import { bookPhotos } from "./book-photos.tsx";
import { nativeClickUp } from "./clickup.ts";
import { abrirDadosDoMac } from "./dados.ts";
import "./pagina.css";

const raiz = document.getElementById("app-local");
if (raiz) {
  const app = createRoot(raiz);
  const dados = abrirDadosDoMac(
    (falha) => app.render(<TelaLocal falha={falha} />),
    undefined,
    nativeClickUp(),
  );
  app.render(
    <ProvedorDeCapaDeLivro porta={bookPhotos}>
      <TelaLocal dados={dados} copia={copiaDoMac()} />
    </ProvedorDeCapaDeLivro>,
  );
}
