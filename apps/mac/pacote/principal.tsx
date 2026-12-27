import "@app/ui/estilos.css";
import { createRoot } from "react-dom/client";
import { CascaDoMac } from "./casca.tsx";

const raiz = document.getElementById("raiz");
if (raiz) createRoot(raiz).render(<CascaDoMac comFilaDeTarefas />);
