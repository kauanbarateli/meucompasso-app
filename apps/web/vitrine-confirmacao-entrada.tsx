import { VitrineDaConfirmacao } from "./vitrine-confirmacao";
import "@app/ui/estilos.css";
import "@app/ui/confirmacao.css";
import { createRoot } from "react-dom/client";

const raiz = document.getElementById("raiz");
if (raiz) createRoot(raiz).render(<VitrineDaConfirmacao />);
