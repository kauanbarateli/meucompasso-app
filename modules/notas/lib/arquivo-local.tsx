import { Botao, Icone } from "@app/ui";
import { type RefObject, useEffect, useRef, useState } from "react";
import type { NotaLida } from "../contrato.ts";
import { lerDocumento, textoDoDocumento } from "../dominio.ts";

export interface ArquivosLocais {
  revisao: number;
  rapida: RefObject<(() => Promise<boolean>) | null>;
  mostrar: () => Promise<void>;
  abrirFora: (caminho: string) => Promise<void>;
  indisponivel: () => void;
}

export type Previa = NotaLida & { caminho?: string | undefined };

// Arquivo que o editor não representa. Exibe só texto, sem interpretar HTML, links ou atalhos.
export function ArquivoEmLeitura({ nota, arquivos }: { nota: Previa; arquivos: ArquivosLocais }) {
  const [erro, avisar] = useState("");
  const titulo = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    titulo.current?.focus();
  }, []);
  const lido = nota.content && lerDocumento(nota.content);
  const texto = lido && "documento" in lido ? textoDoDocumento(lido.documento) : null;
  async function abrir(fora: boolean) {
    avisar("");
    try {
      if (fora) {
        if (!nota.caminho) throw new Error("Sem caminho");
        await arquivos.abrirFora(nota.caminho);
      } else await arquivos.mostrar();
    } catch {
      arquivos.indisponivel();
      avisar(
        fora ? "Não foi possível abrir a nota em outro app." : "Não foi possível mostrar a pasta.",
      );
    }
  }
  return (
    <div className="nota-folha nota-leitura">
      <h2 ref={titulo} tabIndex={-1}>
        {nota.title || "Nota sem título"}
      </h2>
      <p>
        <Icone nome="nota" tamanho={16} />{" "}
        {nota.somente_leitura === "grande"
          ? "Só leitura. O arquivo passa de 512 KiB."
          : "Só leitura. O editor não aceita parte da formatação."}
      </p>
      <div className="nota-escolhas">
        <Botao variante="contorno" onClick={() => void abrir(true)}>
          Abrir em outro app
        </Botao>
        <Botao variante="texto" onClick={() => void abrir(false)}>
          Mostrar no Finder
        </Botao>
      </div>
      {erro && <p role="alert">{erro}</p>}
      {texto != null ? <pre>{texto}</pre> : <p>A prévia não está disponível.</p>}
    </div>
  );
}
