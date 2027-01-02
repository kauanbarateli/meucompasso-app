import { avisoSemConcluir, Botao, Campo, Dialogo, DialogoCabecalho, DialogoCorpo } from "@app/ui";
import { type CoordenadasDoRecorte, RecorteDeImagem } from "@app/ui/recorte-de-imagem";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { CapaNoMac } from "./capa-no-mac.tsx";
import type { ProjetoNaLista } from "./consultar.ts";
import { useEnvio } from "./envio.ts";
import { LocalPhotoDialog } from "./foto-local.tsx";
import { usePortaDaCapa } from "./imagem.tsx";
import { useProjetosNoMac } from "./no-mac.tsx";

export function JanelaDaCapa(props: Parameters<typeof CapaDoServico>[0]) {
  const local = useProjetosNoMac();
  return local ? <LocalPhotoDialog {...props} local={local} /> : <CapaDoServico {...props} />;
}

function CapaDoServico({
  projeto,
  acionador,
  fechar,
  reler,
}: {
  projeto: ProjetoNaLista;
  acionador: HTMLElement;
  fechar(): void;
  reler(): void;
}) {
  const porta = usePortaDaCapa();
  const dialogo = useRef<HTMLDialogElement>(null);
  const selecao = useRef(0);
  const versao = useRef(projeto.version);
  const pendencia = useRef(projeto.capa_pendente_id);
  const [imagem, definirImagem] = useState<ImageBitmap | null>(null);
  const [miniatura, definirMiniatura] = useState<string | null>(null);
  const [erro, definirErro] = useState("");
  const [ocupado, definirOcupado] = useState(false);
  const emCurso = useRef(false);
  const { enviar, causa } = useEnvio();
  useEffect(() => {
    dialogo.current?.showModal();
    return () => {
      selecao.current++;
    };
  }, []);
  useEffect(() => () => imagem?.close(), [imagem]);
  async function escolher(evento: ChangeEvent<HTMLInputElement>) {
    const arquivo = evento.currentTarget.files?.[0];
    evento.currentTarget.value = "";
    if (!arquivo) return;
    const atual = ++selecao.current;
    definirErro("");
    definirImagem(null);
    definirMiniatura(null);
    if (
      !["image/jpeg", "image/png"].includes(arquivo.type) ||
      arquivo.size < 1 ||
      arquivo.size > 10_000_000
    ) {
      definirErro("Escolha uma imagem JPEG ou PNG de até 10 MB.");
      return;
    }
    try {
      const aberta = await createImageBitmap(arquivo);
      if (atual !== selecao.current) {
        aberta.close();
        return;
      }
      if (
        aberta.width > 16_384 ||
        aberta.height > 16_384 ||
        aberta.width * aberta.height > 50_000_000
      ) {
        aberta.close();
        throw new Error("Esta imagem é grande demais. Escolha outra imagem.");
      }
      const escala = Math.min(1, 1024 / Math.max(aberta.width, aberta.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(aberta.width * escala));
      canvas.height = Math.max(1, Math.round(aberta.height * escala));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        aberta.close();
        throw new Error("Não foi possível preparar a imagem.");
      }
      ctx.drawImage(aberta, 0, 0, canvas.width, canvas.height);
      definirMiniatura(canvas.toDataURL("image/jpeg", 0.9));
      definirImagem(aberta);
    } catch (falha) {
      if (atual === selecao.current)
        definirErro(falha instanceof Error ? falha.message : "Não foi possível abrir a imagem.");
    }
  }
  async function cancelar() {
    if (emCurso.current) return;
    if (pendencia.current) {
      emCurso.current = true;
      definirOcupado(true);
      const recibo = await enviar({
        command: "alterarCapaDoProjeto",
        entity_id: projeto.id,
        observed_version: versao.current,
        changes: { pending_cover_id: { seen: pendencia.current, next: null } },
      });
      emCurso.current = false;
      definirOcupado(false);
      if (!recibo) {
        definirErro(
          avisoSemConcluir(
            "Não foi possível cancelar o envio. Confira a conexão e tente de novo.",
            causa.current,
          ),
        );
        return;
      }
      pendencia.current = null;
      reler();
    }
    dialogo.current?.close();
  }
  async function aplicar(recorte: CoordenadasDoRecorte) {
    if (!imagem || !porta?.enviar || emCurso.current) return;
    emCurso.current = true;
    definirOcupado(true);
    definirErro("");
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 1000;
      canvas.height = 800;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Não foi possível preparar o recorte.");
      ctx.drawImage(
        imagem,
        recorte.x * imagem.width,
        recorte.y * imagem.height,
        recorte.width * imagem.width,
        recorte.height * imagem.height,
        0,
        0,
        canvas.width,
        canvas.height,
      );
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Não foi possível preparar o recorte.");
      const id = await porta.enviar(
        new File([blob], "capa.png", { type: "image/png" }),
        async (objeto) => {
          const recibo = await enviar({
            command: "alterarCapaDoProjeto",
            entity_id: projeto.id,
            observed_version: versao.current,
            changes: { pending_cover_id: { seen: pendencia.current, next: objeto } },
          });
          if (!recibo?.version)
            throw new Error("Não foi possível reservar a capa. Confira e tente de novo.");
          versao.current = recibo.version;
          pendencia.current = objeto;
        },
      );
      const recibo = await enviar({
        command: "alterarCapaDoProjeto",
        entity_id: projeto.id,
        observed_version: versao.current,
        changes: {
          cover_id: { seen: projeto.capa_id, next: id },
          pending_cover_id: { seen: id, next: null },
        },
      });
      if (!recibo) throw new Error("Não foi possível aplicar a capa. Confira e tente de novo.");
      pendencia.current = null;
      reler();
      dialogo.current?.close();
    } catch (falha) {
      definirErro(falha instanceof Error ? falha.message : "Não foi possível enviar a capa.");
    } finally {
      emCurso.current = false;
      definirOcupado(false);
    }
  }
  return (
    <Dialogo
      ref={dialogo}
      aria-label="Capa do projeto"
      acionador={acionador}
      onClose={fechar}
      onCancel={(evento) => {
        evento.preventDefault();
        void cancelar();
      }}
    >
      <DialogoCabecalho>
        <h2>Capa do projeto</h2>
      </DialogoCabecalho>
      <DialogoCorpo>
        {porta?.nativa ? (
          <CapaNoMac
            projeto={projeto}
            porta={porta.nativa}
            assumir={() => {
              pendencia.current = null;
            }}
            reler={reler}
            concluir={() => {
              reler();
              dialogo.current?.close();
            }}
            cancelar={() => void cancelar()}
          />
        ) : (
          <>
            <Campo
              id="projeto-capa-arquivo"
              rotulo="Escolher imagem JPEG ou PNG"
              type="file"
              accept="image/jpeg,image/png"
              onChange={(evento) => void escolher(evento)}
              disabled={ocupado}
            />
            {miniatura && imagem ? (
              <RecorteDeImagem
                miniatura={miniatura}
                largura={imagem.width}
                altura={imagem.height}
                proporcao={5 / 4}
                aplicar={(area: CoordenadasDoRecorte) => void aplicar(area)}
                cancelar={() => void cancelar()}
              />
            ) : (
              <Botao variante="texto" onClick={() => void cancelar()} disabled={ocupado}>
                Cancelar
              </Botao>
            )}
          </>
        )}
        {ocupado && <p role="status">Enviando capa…</p>}
        {erro && <p role="alert">{erro}</p>}
      </DialogoCorpo>
    </Dialogo>
  );
}
