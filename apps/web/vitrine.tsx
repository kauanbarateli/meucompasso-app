import { Vitrine } from "./vitrine-interface";
import "@app/ui/estilos.css";
import { createRoot } from "react-dom/client";

const raiz = document.getElementById("raiz");
if (raiz) createRoot(raiz).render(<Vitrine />);
