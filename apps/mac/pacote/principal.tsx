import "./compatibilidade.ts";
import { observarErrosDaInterface } from "@app/cliente/diagnostico";
import { canalDoApp, relatarDiagnosticoDoMac } from "@app/cliente/mac";
import "@app/ui/estilos.css";
import { createRoot } from "react-dom/client";
import { CascaDoMac } from "./casca.tsx";

const raiz = document.getElementById("raiz");
if (raiz) {
  const canal = canalDoApp();
  observarErrosDaInterface(
    window,
    () => {
      const caminho = window.location.pathname;
      if (caminho === "/") return "painel";
      if (caminho === "/ajustes/perfil") return "perfil";
      if (caminho === "/ajustes/conexoes") return "conexoes";
      if (caminho === "/entrar") return "entrada";
      const tela = caminho.slice(1);
      return ["tarefas", "biblioteca", "drive", "ajustes"].includes(tela) ? tela : "nao_encontrado";
    },
    (aviso) => relatarDiagnosticoDoMac(canal, aviso),
  );
  createRoot(raiz).render(<CascaDoMac comFilaDeTarefas />);
}
