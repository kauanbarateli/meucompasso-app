/** No detalhe de um registro: a captura de onde ele veio. */
import { useCliente } from "@app/cliente/interface";
import { useEffect, useState } from "react";
import { respostaOrigem } from "../contrato.ts";

export function OrigemDaCaptura({ tarefa }: { tarefa: { id: string } }) {
  const { dados: porta } = useCliente();
  const [origem, setOrigem] = useState<{ id: string; text: string; created_at: string } | null>(
    null,
  );
  useEffect(() => {
    let vigente = true;
    setOrigem(null);
    void porta
      .consultar("capturaDeOrigem", { id: tarefa.id })
      .then((valor) => {
        const { captura } = respostaOrigem.parse(valor);
        if (vigente) setOrigem(captura);
      })
      // Sem leitura, a tarefa abre sem a linha da origem.
      .catch(() => {});
    return () => {
      vigente = false;
    };
  }, [porta, tarefa.id]);
  if (!origem) return null;
  return (
    <div className="captura-origem">
      <p>
        Veio de uma captura de{" "}
        <time dateTime={origem.created_at}>
          {new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "long" }).format(
            new Date(origem.created_at),
          )}
        </time>
        :
      </p>
      <blockquote className="captura-texto">{origem.text}</blockquote>
    </div>
  );
}
