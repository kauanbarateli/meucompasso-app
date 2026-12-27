/**
 * Uma captura que o serviço não levou: o que foi escrito e informado continua à vista, para
 * copiar. Descartar é a única saída que apaga, e pede confirmação.
 */
import { formatarReais } from "@app/base/dinheiro";
import type { CapturaPresa } from "@app/captura/local";
import { Botao } from "@app/ui";
import { useEffect, useRef, useState } from "react";
import { DESTINOS_DA_CAPTURA } from "./destinos-da-captura.ts";
import type { PresaNaFila } from "./envio.ts";
import { focarTitulo } from "./foco.ts";

/** O que a pessoa informou no destino, com os nomes dos campos na tela. */
function informados({ destino }: CapturaPresa): [string, string][] {
  if (!destino) return [];
  const campos = DESTINOS_DA_CAPTURA.find(({ tipo }) => tipo === destino.tipo)?.campos ?? [];
  return campos.flatMap(({ nome, rotulo, tipo }) => {
    const valor = destino.campos[nome];
    if (valor === null || valor === undefined || valor === "") return [];
    // O envio leva centavos e data ISO: à vista, como a pessoa digitou.
    if (tipo === "dinheiro") return [["Valor", formatarReais(Number(valor))] as [string, string]];
    const lido = tipo === "data" ? String(valor).split("-").reverse().join("/") : String(valor);
    return [[rotulo.replace(" (opcional)", ""), lido] as [string, string]];
  });
}

function paraCopiar(presa: CapturaPresa) {
  const linhas = informados(presa).map(([rotulo, valor]) => `${rotulo}: ${valor}`);
  return [presa.texto, linhas.join("\n")].filter(Boolean).join("\n\n");
}

export function CapturaPresaNaFila({
  presa,
  ocupado,
  erro,
  aoDescartar,
  aoVoltar,
}: {
  presa: PresaNaFila;
  ocupado: boolean;
  erro?: string | null;
  aoDescartar: () => void;
  aoVoltar: () => void;
}) {
  const titulo = useRef<HTMLHeadingElement>(null);
  const manter = useRef<HTMLButtonElement>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [copiado, setCopiado] = useState<string | null>(null);
  useEffect(() => {
    if (titulo.current) focarTitulo(titulo.current);
  }, []);
  useEffect(() => {
    if (confirmando) manter.current?.focus();
  }, [confirmando]);
  const campos = informados(presa);
  const escrito = paraCopiar(presa);

  const virar = DESTINOS_DA_CAPTURA.find(({ tipo }) => tipo === presa.destino?.tipo)?.rotulo;
  const nome =
    presa.sobre === "projeto"
      ? "Mudança de projeto que não saiu"
      : presa.sobre === "nota"
        ? "Nota que não saiu"
        : presa.naoGravada && virar
          ? `${virar}: nada foi criado`
          : "Captura que não saiu";

  async function copiar() {
    try {
      await navigator.clipboard.writeText(escrito);
      setCopiado("Copiado.");
    } catch {
      setCopiado("Não foi possível copiar. Selecione o texto acima.");
    }
  }

  return (
    <section className="tarefa-alerta conflito" aria-label={nome}>
      <h3 ref={titulo} tabIndex={-1}>
        {nome}
      </h3>
      <p>{presa.motivo ?? "O serviço não levou o que foi feito neste Mac."}</p>
      {presa.texto !== null && <p className="conflito-valor">{presa.texto}</p>}
      {campos.length > 0 && (
        <dl>
          {campos.map(([rotulo, valor]) => (
            <div key={rotulo}>
              <dt>{rotulo}</dt>
              <dd className="conflito-valor">{valor}</dd>
            </div>
          ))}
        </dl>
      )}
      {erro && (
        <p role="alert" className="erro">
          {erro}
        </p>
      )}
      <p role="status">{copiado}</p>
      {confirmando ? (
        <>
          <p>Descartar apaga o que está acima. Não dá para desfazer.</p>
          <div className="tarefa-acoes">
            <Botao ref={manter} variante="contorno" onClick={() => setConfirmando(false)}>
              Manter
            </Botao>
            <Botao carregando={ocupado} onClick={aoDescartar}>
              Confirmar descarte
            </Botao>
          </div>
        </>
      ) : (
        <div className="tarefa-acoes">
          {escrito && <Botao onClick={() => void copiar()}>Copiar</Botao>}
          <Botao variante="contorno" disabled={ocupado} onClick={() => setConfirmando(true)}>
            Descartar
          </Botao>
          <Botao variante="texto" disabled={ocupado} onClick={aoVoltar}>
            Voltar
          </Botao>
        </div>
      )}
    </section>
  );
}
