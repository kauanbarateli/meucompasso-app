import "./compatibilidade.ts";
import "@app/ui/estilos.css";
import("../roteiro/principal.ts").catch(e=>{window.err41.push(String(e)+" "+e.stack);});
