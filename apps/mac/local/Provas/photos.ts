// A montagem de prova só substitui a escolha manual por uma imagem do próprio pacote.
import { FalhaDeDados } from "@app/cliente/dados";
import { type FotoLocal, fotosDoMac } from "@app/cliente/mac";
import { calcularRecorte } from "@app/ui/recorte-de-imagem";

function check(value: unknown, step: string): asserts value {
  if (!value) throw Error(step);
}
function mark(step: string) {
  Reflect.get(window, "webkit").messageHandlers.prova.postMessage(step);
}
async function refused(action: Promise<unknown>, code: string) {
  try {
    await action;
  } catch (error) {
    if (error instanceof FalhaDeDados && error.codigo === code) return;
    throw error;
  }
  throw Error(`faltou ${code}`);
}

async function display(photo: FotoLocal, width: number, height: number) {
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(Error("imagem local indisponível"));
    image.src = photo.src;
  });
  check(
    image.naturalWidth === width && Math.abs(image.naturalHeight - height) <= 1,
    `tamanho ${image.naturalWidth} × ${image.naturalHeight}`,
  );
}

type Api = ReturnType<typeof fotosDoMac>;
async function prepare(api: Api, ratio: number, zoom = 1) {
  const start = performance.now();
  const selected = await api.recorte.escolher();
  const preview = performance.now();
  check(selected && selected.width === 4096 && Math.abs(selected.height - 2731) <= 1, "prévia");
  const box = calcularRecorte(selected.width, selected.height, ratio, zoom, 0.5, 0.5);
  const pending = await api.recorte.enviar(
    selected.id,
    box,
    new AbortController().signal,
    () => {},
  );
  return {
    pending,
    start,
    preview,
    cropped: performance.now(),
    side: Math.round(selected.height / zoom),
  };
}

export async function run(mode: string) {
  const owner_id = "11111111-1111-4111-8111-111111111111";
  const profile = fotosDoMac({ purpose: "foto_perfil", owner_id: null });
  const panel = fotosDoMac({ purpose: "capa_painel", owner_id: null });
  const project = fotosDoMac({ purpose: "capa_projeto", owner_id });
  const book = fotosDoMac({ purpose: "capa_livro", owner_id });
  if (mode === "photoFirst") {
    const canceled = await prepare(profile, 1);
    await profile.recorte.descartar(canceled.pending.transferencia);
    await refused(profile.aplicar(canceled.pending, null), "escolha_expirada");
    check((await profile.ler()) === null, "cancelamento");
    for (const [api, ratio, w, h] of [
      [profile, 1, 1024, 1024],
      [panel, 1224 / 198, 4096, 663],
      [book, 2 / 3, 800, 1200],
    ] as const) {
      const { pending } = await prepare(api, ratio);
      await refused(project.aplicar(pending, null), "escolha_expirada");
      await display(await api.aplicar(pending, null), w, h);
    }
    mark("OK destinos");
    let before: string | null = null;
    for (let i = 0; i < 5; i++) {
      const sample = await prepare(project, 5 / 4);
      const photo = await project.aplicar(sample.pending, before);
      const saved = performance.now();
      await display(photo, 1000, 800);
      const loaded = performance.now();
      const times = [
        sample.preview - sample.start,
        sample.cropped - sample.preview,
        saved - sample.cropped,
        loaded - saved,
        loaded - sample.start,
      ];
      mark(`MS115 ${times.map((t) => Math.round(t)).join(" ")}`);
      before = photo.id;
      check((await project.ler())?.id === before, "confirmação");
    }
  } else {
    const old = await profile.ler();
    check(old, "perfil ao reabrir");
    await display(old, 1024, 1024);
    mark(`perfil ${old.id}`);
    const { pending, side } = await prepare(profile, 1, 4);
    check((await profile.ler())?.id === old.id, "troca prematura");
    await refused(profile.aplicar(pending, null), "foto_mudou");
    const replaced = await profile.aplicar(pending, old.id);
    check(mode === "photoRecover" && replaced.id !== old.id, "deveria ter parado");
    await display(replaced, side, side);
    await refused(profile.remover(old.id), "foto_mudou");
    check((await profile.ler())?.id === replaced.id, "remoção desatualizada");
    await profile.remover(replaced.id);
    check((await profile.ler()) === null, "remoção");
    for (const [api, w, h] of [
      [project, 1000, 800],
      [book, 800, 1200],
      [panel, 4096, 663],
    ] as const) {
      const remaining = await api.ler();
      check(remaining, "outra foto");
      await display(remaining, w, h);
    }
    mark("OK troca e remoção");
  }
  return mode;
}
