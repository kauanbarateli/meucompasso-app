/** No detalhe de um registro: a captura de onde ele veio. */
import { useCliente } from "@app/cliente/interface";
import { useEffect, useState } from "react";
import { respostaOrigem } from "../contrato.ts";

const emPalavras = (instante: string) =>
  new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "long" }).format(new Date(instante));

/** De que captura o registro veio, se veio de uma. */
function useOrigem(registro: string) {
  const { dados: porta } = useCliente();
  const [origem, setOrigem] = useState<{ id: string; text: string; created_at: string } | null>(
    null,
  );
  useEffect(() => {
    let vigente = true;
    setOrigem(null);
    void porta
      .consultar("capturaDeOrigem", { id: registro })
      .then((valor) => {
        const { captura } = respostaOrigem.parse(valor);
        if (vigente) setOrigem(captura);
      })
      // Sem leitura, o registro abre sem a linha da origem.
      .catch(() => {});
    return () => {
      vigente = false;
    };
  }, [porta, registro]);
  return origem;
}

/** No topo de uma nota: uma linha, que leva à captura. */
export function OrigemDaNota({ nota }: { nota: { id: string } }) {
  const { navegacao } = useCliente();
  const origem = useOrigem(nota.id);
  if (!origem) return null;
  return (
    <p className="captura-origem">
      <a
        href="/capturas"
        onClick={(evento) => {
          if (evento.metaKey || evento.ctrlKey || evento.shiftKey || evento.altKey) return;
          evento.preventDefault();
          navegacao.irPara("/capturas");
        }}
      >
        Veio de uma captura de {emPalavras(origem.created_at)}
      </a>
    </p>
  );
}

export function OrigemDaCaptura({ tarefa }: { tarefa: { id: string } }) {
  const origem = useOrigem(tarefa.id);
  if (!origem) return null;
  return (
    <div className="captura-origem">
      <p>
        Veio de uma captura de{" "}
        <time dateTime={origem.created_at}>{emPalavras(origem.created_at)}</time>:
      </p>
      <blockquote className="captura-texto">{origem.text}</blockquote>
    </div>
  );
}
