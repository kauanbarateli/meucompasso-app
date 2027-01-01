import "./compatibilidade.ts";
import { observarErrosDaInterface } from "@app/cliente/diagnostico";
import { canalDoApp, relatarDiagnosticoDoMac } from "@app/cliente/mac";
import "@app/ui/estilos.css";
import { createRoot } from "react-dom/client";
import { CascaDoMac } from "./casca.tsx";
import { telaDoDiagnosticoDoMac } from "./diagnostico.ts";

const raiz = document.getElementById("app-mac");
if (raiz) {
  const canal = canalDoApp();
  observarErrosDaInterface(
    window,
    () => telaDoDiagnosticoDoMac(window.location.pathname),
    (aviso) => relatarDiagnosticoDoMac(canal, aviso),
  );
  createRoot(raiz).render(<CascaDoMac comFilaDeTarefas />);
}
