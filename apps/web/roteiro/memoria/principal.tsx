import "@app/ui/estilos.css";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { fuso, instante } from "@app/base/tempo";
import { observarErrosDaInterface } from "@app/cliente/diagnostico";
import { criarRegistroDeJanelas, ProvedorDoCliente } from "@app/cliente/interface";
import { createRoot } from "react-dom/client";
import produto from "../../../../produto.json";
import { ConfirmarEmail } from "../../telas/confirmar-email.tsx";
import { EstruturaDaCasca } from "../../telas/estrutura.tsx";
import { RecuperarContaPendente } from "../../telas/recuperar-conta-pendente.tsx";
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

const janelasDeProva = criarRegistroDeJanelas();
window.addEventListener("cobertura-de-prova", () => janelasDeProva.notificar());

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
if (raiz && location.pathname === "/confirmar-email") {
  createRoot(raiz).render(<ConfirmarEmail nome={produto.name} />);
} else if (raiz && location.pathname === "/recuperar-conta") {
  createRoot(raiz).render(
    <RecuperarContaPendente nome={produto.name} textos={{ privacidade: 1, termos: 1 }} />,
  );
} else if (raiz) {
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
      registroDeJanelas={janelasDeProva}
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
