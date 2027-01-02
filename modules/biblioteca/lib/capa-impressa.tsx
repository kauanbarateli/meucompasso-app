import { useCliente } from "@app/cliente/interface";
import { useState } from "react";
import { LIMITES, type LivroLido } from "../contrato.ts";
import { useImagemDoLivro } from "./foto-livro.tsx";

// As gravuras dependem do título, nunca da ordem da estante. A mesma edição
// continua reconhecível na ficha e na janela de registro, mesmo sem rede.
const aneis = Array.from({ length: 25 }, (_, i) => (i + 1) * 4);
function Gravura({ modelo }: { modelo: number }) {
  switch (modelo) {
    case 0:
      return (
        <>
          <path fill="var(--mc-conta-avatar-texto)" d="M7 100V55Q7 0 64 0H120V100Z" />
          <path fill="var(--mc-grafico-anterior)" d="M22 100V54Q22 0 77 0H120V100Z" />
          <circle cx="96" cy="24" r="19" fill="var(--mc-livro-capa-texto)" />
          <path fill="var(--mc-fundo-painel-entrada)" d="M22 49 42 33 64 47 84 40 120 22V100H22Z" />
          <path fill="var(--mc-texto-marcado-sobre-foto)" d="M22 52H120V100H22Z" />
          <path fill="var(--mc-livro-capa-texto)" d="M43 65 64 28V65ZM67 39 78 65H67Z" />
          <path fill="var(--mc-fundo-painel-entrada)" d="M41 67H81L74 72H49ZM64 100 120 72V100Z" />
          <path
            stroke="var(--mc-livro-capa-filete)"
            d="M29 59H37M80 57H107M24 75H51M56 75H72M48 79H77M58 83H68M44 85H55M88 69H93M102 66H113M25 91H45"
          />
        </>
      );
    case 1:
      return (
        <g fill="none" stroke="var(--mc-conta-avatar-fundo)">
          {aneis.map((raio) => (
            <circle key={raio} cx="83" cy={raio * 0.35 + 58} r={raio} />
          ))}
        </g>
      );
    case 2:
      return (
        <>
          <path fill="var(--mc-conta-avatar-texto)" d="M0 94 120 0V100H0Z" />
          <circle cx="50" cy="60" r="34" fill="var(--mc-fundo-painel-entrada)" />
        </>
      );
    case 3:
      return (
        <>
          <circle cx="72" cy="48" r="26" fill="var(--mc-livro-capa-texto)" />
          <path fill="var(--mc-fundo-painel-entrada)" d="M0 63 120 46V100H0Z" />
          <path fill="var(--mc-grafico-anterior)" d="M4 58 116 76 120 100H0Z" />
          <path fill="var(--mc-texto-marcado-sobre-foto)" d="M0 79 120 63V100H0Z" />
          <path
            stroke="var(--mc-livro-capa-filete)"
            d="M52 76H91M62 80H96M44 84H70M57 89H79M72 86H88M61 93H83M52 96H66"
          />
        </>
      );
    case 4:
      return (
        <>
          <path fill="var(--mc-origem-clickup)" d="M0 0Q40 20 74 9T120 6V100H0Z" />
          <circle cx="86" cy="40" r="19" fill="var(--mc-conta-avatar-fundo)" />
          <path fill="var(--mc-grafico-anterior)" d="M0 79Q49 38 120 50V100H0Z" />
          <path fill="var(--mc-livro-capa-filete)" d="M0 32Q40 66 120 65V100H0Z" />
          <path fill="var(--mc-fundo-painel-entrada)" d="M0 89Q82 81 120 58V100H0Z" />
        </>
      );
    default:
      return (
        <>
          <path fill="var(--mc-conta-avatar-texto)" d="M0 0H120V100H0Z" />
          <path
            stroke="var(--mc-fundo-painel-entrada)"
            strokeWidth="var(--mc-space-12)"
            d="M0 105 63 -5M25 105 88 -5M50 105 113 -5M75 105 138 -5M100 105 163 -5M-25 105 38 -5M-50 105 13 -5"
          />
        </>
      );
  }
}

// No Mac, só a casca que atende a rota local anuncia o sinal (ADR 0147).
export function useCapasDisponiveis() {
  const { semInternet } = useCliente();
  const noMac = typeof document !== "undefined" && document.getElementById("app-mac") !== null;
  return (
    !semInternet &&
    (!noMac || (globalThis as { __capaRealNoMac?: boolean }).__capaRealNoMac === true)
  );
}

type LivroDaCapa = Pick<LivroLido, "title" | "author" | "capa" | "cover_id" | "photo_id">;
export function imagemDaCapa(id: number | null | undefined, endereco: string | null | undefined) {
  if (id == null || !Number.isInteger(id) || id < 1 || id > LIMITES.medida) return undefined;
  const rota = `/api/v1/capas/${id}`;
  return endereco === rota ? rota : undefined;
}

function ImagemDaCapa({ endereco }: { endereco: string }) {
  const [carregada, mostrar] = useState(false);
  return (
    <img
      className="biblioteca-foto"
      src={endereco}
      alt=""
      data-pronta={carregada}
      onLoad={() => mostrar(true)}
      onError={() => mostrar(false)}
    />
  );
}

export function CapaImpressa({
  livro,
  previa,
}: {
  livro: LivroDaCapa;
  previa?: string | undefined;
}) {
  const privada = useImagemDoLivro(livro.photo_id);
  const online = useCapasDisponiveis() && imagemDaCapa(livro.cover_id, livro.capa);
  const foto = previa ?? privada ?? online;
  let codigo = 0;
  for (const letra of livro.title) codigo = (codigo * 31 + letra.charCodeAt(0)) % 65521;
  const modelo = codigo % 6;
  return (
    <span className="biblioteca-impressao" data-modelo={modelo} aria-hidden="true">
      <span className="biblioteca-capa-nome">{livro.title}</span>
      {livro.author && <small className="biblioteca-capa-autor">{livro.author}</small>}
      <svg viewBox="0 0 120 100" aria-hidden="true" focusable="false">
        <Gravura modelo={modelo} />
      </svg>
      {foto && <ImagemDaCapa key={foto} endereco={foto} />}
    </span>
  );
}
