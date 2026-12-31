/**
 * O que o WebKit mais antigo que o app aceita (macOS 13.3, Safari 16.4) ainda não tem e o app usa.
 * Vai antes de tudo na entrada do pacote.
 */

/** `Map.groupBy` chegou no Safari 17.4, e a fila do app, as notas e a captura o usam. */
function agrupar<Chave, Item>(
  itens: Iterable<Item>,
  chaveDe: (item: Item, indice: number) => Chave,
) {
  const grupos = new Map<Chave, Item[]>();
  let indice = 0;
  for (const item of itens) {
    const chave = chaveDe(item, indice++);
    const grupo = grupos.get(chave);
    if (grupo) grupo.push(item);
    else grupos.set(chave, [item]);
  }
  return grupos;
}

(Map as { groupBy?: unknown }).groupBy ??= agrupar;

// Sem importar nem exportar nada, o compilador não o trata como módulo.
export {};
const storage = new Map<string,string>();
window.store41={
 getItem:(k:string)=>storage.get(k)??null,
 removeItem:(k:string)=>storage.delete(k),
 setItem:(k:string,v:string)=>storage.set(k,v)
};
window.err41=[];
window.addEventListener('error',e=>window.err41.push(String(e.message)));
window.addEventListener('unhandledrejection',e=>window.err41.push(String(e.reason)));
if(!crypto.randomUUID) crypto.randomUUID=()=> '00000000-0000-4000-8000-'+String(100000000000+Math.floor(Math.random()*500000000000));
