import "@app/ui/estilos.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Isolada } from "./isolada-interface";

const raiz = document.getElementById("raiz");
if (raiz)
  createRoot(raiz).render(
    <StrictMode>
      <Isolada />
    </StrictMode>,
  );
