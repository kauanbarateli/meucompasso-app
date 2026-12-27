import "@app/ui/estilos.css";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { instante } from "@app/base/tempo";
import { criarDadosHttp } from "@app/cliente/http";
import { ProvedorDoCliente } from "@app/cliente/interface";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { TelaDoCofre } from "../interface.tsx";

const tema = new URLSearchParams(location.search).get("tema");
document.documentElement.dataset.mcTheme = tema === "grafite" ? "grafite" : "claro";
const relogio = { agora: () => instante(new Date().toISOString()) };
const ids = criarGeradorDeIds({
  relogio,
  preencherComAleatorios: (bytes) => crypto.getRandomValues(bytes as Uint8Array<ArrayBuffer>),
});
const dados = criarDadosHttp("0198c3a0-0000-7000-8000-0000000000aa");
let campoLembrado = false;
Object.defineProperty(window, "__cofreTemCampoLembrado", { get: () => campoLembrado });
const raiz = document.getElementById("tela");
if (!raiz) throw new Error("Falta a raiz da prova.");
createRoot(raiz).render(
  <ProvedorDoCliente
    dados={dados}
    ids={ids}
    relogio={relogio}
    navegacao={{ endereco: "/cofre", irPara: () => {} }}
  >
    {createElement(TelaDoCofre, {
      observarFoco: (temCampo) => {
        campoLembrado = temCampo;
      },
    })}
  </ProvedorDoCliente>,
);
