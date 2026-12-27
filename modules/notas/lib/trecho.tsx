/** O começo de uma nota, para quem a mostra ao lado de outro registro. */
import { useCliente } from "@app/cliente/interface";
import { useEffect, useState } from "react";
import { respostaNota } from "../contrato.ts";
import { lerDocumento, textoDoDocumento } from "../dominio.ts";

const MAXIMO = 180;
const data = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short" });

function resumir(conteudo: string | null) {
  const lido = conteudo === null ? null : lerDocumento(conteudo);
  if (!lido || !("documento" in lido)) return "";
  const letras = [...textoDoDocumento(lido.documento).trim()];
  return letras.length > MAXIMO ? `${letras.slice(0, MAXIMO).join("")}…` : letras.join("");
}

/** Sem leitura, não mostra nada: quem a hospeda já tem o título e o caminho até a nota. */
export function TrechoDaNota({ nota }: { nota: { id: string } }) {
  const { dados } = useCliente();
  const [lida, setLida] = useState<{ texto: string; mudada: string }>();
  useEffect(() => {
    let vale = true;
    dados
      .consultar("nota", { id: nota.id })
      .then((resposta) => {
        const { content, changed_at } = respostaNota.parse(resposta);
        if (vale) setLida({ texto: resumir(content), mudada: changed_at });
      })
      .catch(() => {});
    return () => {
      vale = false;
    };
  }, [dados, nota.id]);
  if (!lida) return null;
  return (
    <div className="nota-trecho">
      <time dateTime={lida.mudada}>{data.format(new Date(lida.mudada))}</time>
      {lida.texto && <blockquote>{lida.texto}</blockquote>}
    </div>
  );
}
