import { FalhaDeDados } from "@app/cliente/dados";
import type { FotoLocal } from "@app/cliente/mac";
import { Botao, Dialogo, DialogoCabecalho, DialogoCorpo, DialogoRodape } from "@app/ui";
import { type CoordenadasDoRecorte, RecorteDeImagem } from "@app/ui/recorte-de-imagem";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import type { ProjetoNaLista } from "./consultar.ts";
import { useEnvio } from "./envio.ts";
import { useProjetosNoMac } from "./no-mac.tsx";

type Local = NonNullable<ReturnType<typeof useProjetosNoMac>>;
type Photos = ReturnType<Local["fotos"]>;
type Preview = Awaited<ReturnType<Photos["recorte"]["escolher"]>>;

// A referência da foto pertence ao Mac, não à consulta do site. Só buscamos
// imagens das pastas à vista e sem gravura, ou do formulário em edição.
export function useLocalPhoto(id?: string, tile?: RefObject<HTMLElement | null>) {
  const local = useProjetosNoMac();
  const photos = local?.fotos;
  const change = local?.photoChange.id === id ? local?.photoChange : undefined;
  const [current, setCurrent] = useState<{ owner: string; src: string } | null>(null);
  useEffect(() => {
    if (!id || !photos) return;
    let active = true;
    const read = async () => {
      const photo = await photos(id)
        .ler()
        .catch(() => null);
      if (active) setCurrent(photo ? { owner: id, src: photo.src } : null);
    };
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      void read();
    });
    if (tile?.current && !change) observer.observe(tile.current);
    else void read();
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [photos, id, tile, change]);
  return current?.owner === id ? current : null;
}

function message(error: unknown) {
  const code = error instanceof FalhaDeDados ? error.codigo : "";
  if (code === "foto_mudou") return "A foto mudou. Confira a capa antes de tentar de novo.";
  if (code === "escolha_expirada") return "O recorte expirou. Escolha a imagem de novo.";
  if (code === "foto_invalida") return "Escolha outra imagem JPEG ou PNG de até 10 MB.";
  return "O Mac não confirmou a alteração. Confira a capa antes de tentar de novo.";
}

export function LocalPhotoDialog({
  projeto,
  acionador,
  fechar,
  reler,
  local,
}: {
  projeto: ProjetoNaLista;
  acionador: HTMLElement;
  fechar: () => void;
  reler: () => void;
  local: Local;
}) {
  const { id } = projeto;
  const photos = useMemo(() => local.fotos(id), [local.fotos, id]);
  const dialog = useRef<HTMLDialogElement>(null);
  const [photo, setPhoto] = useState<FotoLocal | null>();
  const [preview, setPreview] = useState<Preview>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const selection = useRef<string | null>(null);
  const busy = useRef(false);
  const save = useEnvio();
  const cancel = () => {
    if (!busy.current) dialog.current?.close();
  };

  useEffect(() => {
    dialog.current?.showModal();
    let active = true;
    void photos
      .ler()
      .then((current) => {
        if (active) setPhoto(current);
      })
      .catch(() => {
        if (active) setError("Não foi possível ler a capa. Feche e tente de novo.");
      });
    return () => {
      active = false;
      if (selection.current) void photos.recorte.descartar(selection.current).catch(() => {});
    };
  }, [photos]);

  async function choose() {
    if (busy.current) return;
    busy.current = true;
    setError("");
    setStatus("Abrindo imagem…");
    try {
      const picked = await photos.recorte.escolher();
      selection.current = picked?.id ?? null;
      setPreview(picked);
    } catch (e) {
      setError(message(e));
    } finally {
      setStatus("");
      busy.current = false;
    }
  }

  async function change(crop?: CoordenadasDoRecorte) {
    if (busy.current || photo === undefined || (crop ? !preview : !photo)) return;
    busy.current = true;
    setError("");
    setStatus("Salvando capa…");
    try {
      if (crop && preview) {
        const result = await photos.recorte.enviar(
          preview.id,
          crop,
          new AbortController().signal,
          setStatus,
        );
        try {
          setPhoto(await photos.aplicar(result, photo?.id ?? null));
        } catch (e) {
          // Mesmo sem recibo, a troca pode já ter sido confirmada no disco.
          const actual = await photos.ler();
          setPhoto(actual);
          if (actual?.id !== result.id) throw e;
        }
        selection.current = null;
        setPreview(null);
        if (projeto.cena) {
          const saved = await save.enviar({
            command: "editarProjeto",
            entity_id: id,
            observed_version: projeto.version,
            changes: { cover_scene: { seen: projeto.cena, next: null } },
          });
          if (!saved) {
            setError("Foto guardada. Em Editar projeto, escolha Foto guardada para usá-la.");
            return;
          }
        }
      } else if (photo) {
        try {
          await photos.remover(photo.id);
        } catch (e) {
          if (await photos.ler()) throw e;
        }
      }
      dialog.current?.close();
    } catch (e) {
      if (selection.current) await photos.recorte.descartar(selection.current).catch(() => {});
      selection.current = null;
      setPreview(null);
      setConfirm(false);
      setPhoto(await photos.ler().catch(() => undefined));
      setError(message(e));
    } finally {
      busy.current = false;
      setStatus("");
      local.refreshPhoto({ id });
      reler();
    }
  }

  return (
    <Dialogo
      ref={dialog}
      aria-label="Capa do projeto"
      acionador={acionador}
      onClose={fechar}
      onCancel={(event) => {
        if (busy.current) event.preventDefault();
      }}
    >
      <DialogoCabecalho>
        <h2>{confirm ? "Remover a foto?" : "Capa do projeto"}</h2>
      </DialogoCabecalho>
      <DialogoCorpo>
        {status ? (
          <p role="status">{status}</p>
        ) : preview ? (
          <div className="recorte-projeto-local">
            <RecorteDeImagem
              miniatura={preview.thumbnail}
              largura={preview.width}
              altura={preview.height}
              proporcao={5 / 4}
              aplicar={change}
              cancelar={cancel}
            />
            {photo && <p>Aplicar o recorte substitui a foto guardada.</p>}
          </div>
        ) : confirm ? (
          <p>Só a cópia do app será apagada. Isso não tem volta.</p>
        ) : photo ? (
          <img className="foto-projeto-local" src={photo.src} alt="Foto guardada" />
        ) : (
          !error && (
            <p>
              {photo === undefined
                ? "Lendo a capa…"
                : "Escolha uma imagem JPEG ou PNG de até 10 MB."}
            </p>
          )
        )}
        {error && (
          <p role="alert" className="erro">
            {error}
          </p>
        )}
      </DialogoCorpo>
      {!status && !preview && (
        <DialogoRodape>
          <Botao variante="texto" onClick={cancel}>
            Cancelar
          </Botao>
          {confirm ? (
            <Botao variante="perigo" onClick={() => void change()}>
              Remover de vez
            </Botao>
          ) : (
            <>
              {photo && (
                <Botao variante="texto" onClick={() => setConfirm(true)}>
                  Remover foto
                </Botao>
              )}
              <Botao disabled={photo === undefined} onClick={choose}>
                {photo ? "Trocar foto" : "Escolher foto"}
              </Botao>
            </>
          )}
        </DialogoRodape>
      )}
    </Dialogo>
  );
}
