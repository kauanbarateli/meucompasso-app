import "@app/ui/estilos.css";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { fuso, instante } from "@app/base/tempo";
import { ProvedorDoCliente } from "@app/cliente/interface";
import { observarErrosDaInterface } from "@app/cliente/diagnostico";
import { createRoot } from "react-dom/client";
import { EstruturaDaCasca } from "../../telas/estrutura.tsx";
import { observarRetomada } from "../../telas/retomada-da-pagina.ts";
import { AcoesDeTarefasDeProva } from "./acoes-de-tarefas.tsx";
import { SECOES_DE_PROVA, TELAS_DE_PROVA } from "./blocos-de-prova.tsx";
import { comContaSintetica } from "./conta.ts";
import { criarDadosEmMemoria } from "./dados.ts";

declare global {
  interface Window {
    avisosDeDiagnosticoDeProva: unknown[];
  }
}
if (new URLSearchParams(location.search).has("diagnosticoDeProva")) {
  window.avisosDeDiagnosticoDeProva = [];
  observarErrosDaInterface(
    new EventTarget(),
    () => "painel",
    async (aviso) => {
      window.avisosDeDiagnosticoDeProva.push(aviso);
    },
  );
}

const relogio = { agora: () => instante(new Date().toISOString()) };
const pedido = new URLSearchParams(location.search).get("fuso");
const { porta, controle } = criarDadosEmMemoria(pedido ? fuso(pedido) : null, relogio);
window.memoria = controle;

const ids = criarGeradorDeIds({
  relogio,
  preencherComAleatorios: (bytes) => {
    crypto.getRandomValues(bytes as Uint8Array<ArrayBuffer>);
  },
});

const acoesDeTarefas = new URLSearchParams(location.search).get("acoesDeTarefas");
const raiz = document.getElementById("raiz");
if (raiz) {
  createRoot(raiz).render(
    <ProvedorDoCliente
      dados={comContaSintetica(porta, pedido ? fuso(pedido) : null)}
      {...(new URLSearchParams(location.search).has("iniciaisInvalidos")
        ? {
            iniciais: {
              minhaConta: { email: "clara@exemplo.invalid", fuso: "America/Sao_Paulo" },
              tarefasDeHoje: {},
            },
          }
        : {})}
      relogio={relogio}
      ids={ids}
      segurarJanelas={() => sessionStorage.getItem("segurarJanelasDeProva") === "sim"}
      // Não há tela de entrada aqui: o pacote do Mac entra pelo navegador do sistema.
      navegacao={{
        endereco: location.pathname,
        observarRetomada,
        irPara: (destino) =>
          destino.startsWith("/")
            ? history.pushState(null, "", destino)
            : location.assign(`#${destino}`),
        observar: (aoMudar) => {
          const atualizar = () => aoMudar(location.pathname);
          window.addEventListener("popstate", atualizar);
          return () => window.removeEventListener("popstate", atualizar);
        },
      }}
    >
      {acoesDeTarefas ? (
        <AcoesDeTarefasDeProva modo={acoesDeTarefas} />
      ) : (
        <EstruturaDaCasca
          {...(new URLSearchParams(location.search).has("secoesDeProva")
            ? { secoes: SECOES_DE_PROVA }
            : {})}
          {...(new URLSearchParams(location.search).has("blocosDeProva")
            ? { telas: TELAS_DE_PROVA }
            : {})}
        />
      )}
    </ProvedorDoCliente>,
  );
}
