import type { PortaDeCapaDeLivro } from "@app/biblioteca/interface";
import { fotosDoMac } from "@app/cliente/mac";

const slot = (owner_id: string) => fotosDoMac({ purpose: "capa_livro", owner_id });
let selected: { owner: string; id: string } | undefined;

export const bookPhotos: PortaDeCapaDeLivro = {
  local: true,
  async ler(id) {
    return `/api/v1/fotos/${id}`;
  },
  nativa: {
    semInternet: false,
    remover: (owner, previous) => slot(owner).remover(previous),
    async escolher(owner) {
      if (!owner) throw new Error("Livro indisponível.");
      const image = await slot(owner).recorte.escolher();
      selected = image ? { owner, id: image.id } : undefined;
      return image;
    },
    async descartar(id) {
      if (selected?.id !== id) return;
      const { owner } = selected;
      selected = undefined;
      await slot(owner).recorte.descartar(id);
    },
    async enviar(id, crop, book, signal, notify) {
      if (selected?.id !== id || selected.owner !== book.id) throw new Error("conflito");
      const target = slot(book.id);
      const image = await target.recorte.enviar(id, crop, signal, notify);
      signal.throwIfAborted();
      await target.aplicar(image, book.photo_id);
      selected = undefined;
    },
  },
};
