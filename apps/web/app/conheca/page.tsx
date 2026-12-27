import { gerarMetadados, PaginaPublica } from "../../telas/conheca/pagina-publica.tsx";

export const generateMetadata = gerarMetadados;

/** O interruptor do cadastro é lido a cada pedido, e não na compilação. */
export const dynamic = "force-dynamic";

export default PaginaPublica;
