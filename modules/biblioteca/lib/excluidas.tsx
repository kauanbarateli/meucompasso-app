import { useCliente, useConsulta } from "@app/cliente/interface";
import {
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  Icone,
} from "@app/ui";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { useEnvioDeLeitura } from "./cliente.ts";

const deleted = z.object({
  obras: z.array(
    z.object({
      id: z.uuid(),
      version: z.number().int().positive(),
      tipo: z.enum(["book", "series", "film"]),
      titulo: z.string(),
    }),
  ),
});
const kinds = { book: "Livro", series: "Série", film: "Filme" };

export function ObrasExcluidas({ back }: { back: () => void }) {
  const { dados } = useCliente();
  const list = useConsulta("obrasExcluidas", { mudaComDia: false, validar: deleted.parse });
  const { enviar, enviando, pendente } = useEnvioDeLeitura();
  const heading = useRef<HTMLHeadingElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [trigger, setTrigger] = useState<HTMLButtonElement>();
  const [error, showError] = useState("");
  const [notice, announce] = useState("");
  const items = list.dados?.obras ?? [];

  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    if (trigger) dialog.current?.showModal();
  }, [trigger]);

  function close() {
    if (pendente.current) return;
    dialog.current?.close();
    setTrigger(undefined);
    showError("");
    trigger?.focus();
  }

  async function update(item?: (typeof items)[number]) {
    if (pendente.current || (!item && !dialog.current?.open)) return;
    showError("");
    announce("");
    try {
      const receipt = await enviar(
        item
          ? {
              command: "desfazerExclusaoDeObra",
              entity_id: item.id,
              observed_version: item.version,
              changes: { deleted: { seen: true, next: false } },
            }
          : {
              command: "esvaziarObrasExcluidas",
              entity_id: dados.conta,
              observed_version: null,
              changes: {},
            },
      );
      if (receipt?.result !== "applied") throw new Error();
      if (!item) close();
      list.alterar(({ obras }) => ({
        obras: item ? obras.filter(({ id }) => id !== item.id) : [],
      }));
      announce(item ? `Obra restaurada. ${item.titulo}` : "Obras apagadas de vez.");
      heading.current?.focus();
      void list.revalidar();
    } catch {
      showError("Não foi possível confirmar. Confira a lista e tente de novo.");
      void list.revalidar();
    }
  }

  return (
    <div className="biblioteca-tela">
      <header className="biblioteca-titulo">
        <div>
          <Botao variante="texto" disabled={enviando} onClick={back}>
            <Icone nome="voltar" /> Biblioteca
          </Botao>
          <h1 ref={heading} tabIndex={-1}>
            Excluídas
          </h1>
        </div>
        {items.length > 0 && (
          <Botao
            variante="contorno"
            disabled={enviando || !!list.erro}
            onClick={(e) => {
              setTrigger(e.currentTarget);
              showError("");
              announce("");
            }}
          >
            Esvaziar
          </Botao>
        )}
      </header>
      {list.erro ? (
        <p role="alert">
          Não foi possível ler as obras excluídas.{" "}
          <Botao variante="texto" onClick={list.tentarDeNovo}>
            Tentar novamente
          </Botao>
        </p>
      ) : !list.dados ? (
        <Esqueleto rotulo="Lendo obras excluídas" />
      ) : !items.length ? (
        <p>Nenhuma obra excluída.</p>
      ) : (
        <ul className="biblioteca-excluidas" aria-label="Obras excluídas">
          {items.map((item) => (
            <li key={item.id}>
              <div>
                <strong>{item.titulo}</strong>
                <small>{kinds[item.tipo]}</small>
              </div>
              <Botao
                variante="suave"
                disabled={enviando}
                aria-label={`Restaurar ${item.titulo}`}
                onClick={() => void update(item)}
              >
                Restaurar
              </Botao>
            </li>
          ))}
        </ul>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && !trigger && <p role="alert">{error}</p>}
      {trigger && (
        <Dialogo
          ref={dialog}
          acionador={trigger}
          focoInicialRef={cancel}
          focoAlternativoRef={heading}
          aria-labelledby="biblioteca-apagar"
          aria-describedby="biblioteca-efeito"
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
          onClose={(event) => {
            if (event.currentTarget === dialog.current) setTrigger(undefined);
          }}
        >
          <DialogoCabecalho>
            <h2 id="biblioteca-apagar">Esvaziar Excluídas?</h2>
          </DialogoCabecalho>
          <DialogoCorpo>
            <p id="biblioteca-efeito">
              As obras excluídas, o histórico delas e as fotos dos livros serão apagados de vez.
              Isso não tem volta. As notas ficam em Notas.
            </p>
            {error && <p role="alert">{error}</p>}
          </DialogoCorpo>
          <DialogoRodape>
            <Botao ref={cancel} variante="texto" disabled={enviando} onClick={close}>
              Cancelar
            </Botao>
            <Botao variante="perigo" carregando={enviando} onClick={() => void update()}>
              Esvaziar
            </Botao>
          </DialogoRodape>
        </Dialogo>
      )}
    </div>
  );
}
