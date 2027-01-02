"use client";

/**
 * As imagens de baixo da primeira tela só são buscadas depois de a página carregar e quando a
 * pessoa chega perto: `loading="lazy"` sozinho não basta, porque o navegador as busca logo em
 * página curta.
 */
import { useEffect, useRef, useState } from "react";
import { Imagem, type Recorte } from "./quadro.tsx";

export function ImagemSobDemanda(props: { de: Recorte; alt: string }) {
  const lugar = useRef<HTMLSpanElement>(null);
  const [buscar, setBuscar] = useState(false);
  useEffect(() => {
    let observador: IntersectionObserver | undefined;
    const observar = () => {
      if (!("IntersectionObserver" in window)) {
        setBuscar(true);
        return;
      }
      observador = new IntersectionObserver(
        ([entrada]) => {
          if (!entrada?.isIntersecting) return;
          setBuscar(true);
          observador?.disconnect();
        },
        { rootMargin: "400px" },
      );
      const quadro = lugar.current?.firstElementChild;
      if (quadro) observador.observe(quadro);
    };
    if (document.readyState === "complete") observar();
    else window.addEventListener("load", observar, { once: true });
    return () => {
      window.removeEventListener("load", observar);
      observador?.disconnect();
    };
  }, []);
  return (
    <span ref={lugar} className="conheca-lugar">
      <Imagem {...props} espera={!buscar} />
      {!buscar && (
        <noscript>
          <Imagem {...props} />
        </noscript>
      )}
    </span>
  );
}
