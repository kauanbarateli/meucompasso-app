/** Montagem sintética da casca web para provar foco do Cofre ao cobrir e descobrir a conta. */
import "@app/ui/estilos.css";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { instante } from "@app/base/tempo";
import { criarDadosHttp } from "@app/cliente/http";
import { ProvedorDoCliente } from "@app/cliente/interface";
import { TelaDoCofre } from "@app/cofre/interface";
import { createRoot } from "react-dom/client";
import { VigiaDaSessao } from "../telas/saida.tsx";

const relogio = { agora: () => instante(new Date().toISOString()) };
const ids = criarGeradorDeIds({
  relogio,
  preencherComAleatorios: (bytes) => crypto.getRandomValues(bytes as Uint8Array<ArrayBuffer>),
});
const dados = criarDadosHttp("0198c3a0-0000-7000-8000-0000000000aa");
const raiz = document.getElementById("tela");
if (!raiz) throw new Error("Falta a raiz da prova.");
createRoot(raiz).render(
  <ProvedorDoCliente
    dados={dados}
    ids={ids}
    relogio={relogio}
    navegacao={{ endereco: "/cofre", irPara: () => {} }}
  >
    <button type="button" className="busca-botao">
      Buscar
    </button>
    <div data-com-conta>
      <TelaDoCofre />
    </div>
    <VigiaDaSessao conta={dados.conta} dados={dados} />
  </ProvedorDoCliente>,
);
