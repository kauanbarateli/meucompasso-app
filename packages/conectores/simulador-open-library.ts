/** A Open Library de faz de conta: um livro com capa, sem rede, com os pedidos anotados. */

export type SituacaoDaOpenLibrary = "normal" | "sem_capa" | "fora_do_ar";

const IMAGEM = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);

export function simularOpenLibrary() {
  let situacao: SituacaoDaOpenLibrary = "normal";
  const pedidos: { endereco: string; cabecalhos: Record<string, string> }[] = [];

  const buscar: typeof fetch = async (entrada, opcoes) => {
    const endereco = new URL(entrada instanceof Request ? entrada.url : entrada);
    pedidos.push({
      endereco: endereco.href,
      cabecalhos: Object.fromEntries(new Headers(opcoes?.headers)),
    });
    if (situacao === "fora_do_ar") throw new TypeError("Open Library fora do ar.");
    if (endereco.hostname === "covers.openlibrary.org") {
      return situacao === "sem_capa"
        ? new Response(null, { status: 404 })
        : new Response(IMAGEM, { headers: { "content-type": "image/jpeg" } });
    }
    return Response.json({
      docs: [
        {
          title: "Livro sintético",
          author_name: ["Autora sintética"],
          first_publish_year: 1999,
          ...(situacao === "sem_capa" ? {} : { cover_i: 240727 }),
        },
      ],
    });
  };

  return {
    buscar,
    pedidos,
    programar(nova: SituacaoDaOpenLibrary) {
      situacao = nova;
    },
    reiniciar() {
      situacao = "normal";
      pedidos.length = 0;
    },
  };
}
