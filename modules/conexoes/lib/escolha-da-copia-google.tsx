"use client";

import { Botao, Dialogo, DialogoCabecalho, DialogoCorpo, DialogoRodape } from "@app/ui";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

export type FormatoDaCopiaGoogle = "pdf" | "editavel" | "original";
export type SituacaoDaCopiaGoogle =
  | { tipo: "carregando" }
  | { tipo: "escolha"; podeBaixar: boolean; documentoGoogle: boolean }
  | { tipo: "enviando" }
  | { tipo: "copiando" }
  | { tipo: "pronta" }
  | { tipo: "falhou"; motivo: string; mensagem?: string }
  | { tipo: "erro"; mensagem?: string };

/** A tela não recebe identidade, domínio nem credencial; a confirmação é sempre exigida. */
export function EscolhaDaCopiaGoogle({
  nome,
  situacao,
  acionador,
  fechar,
  vincular,
  copiar,
  tentarNovamente,
  destinos,
  destinoInvalido = false,
}: {
  nome: string;
  situacao: SituacaoDaCopiaGoogle;
  acionador: HTMLElement | null;
  fechar: () => void;
  vincular?: (() => void) | undefined;
  copiar: (entrada: { formato: FormatoDaCopiaGoogle; confirmouOrganizacao: true }) => void;
  tentarNovamente: () => void;
  destinos?: ReactNode;
  destinoInvalido?: boolean;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [formato, escolherFormato] = useState<FormatoDaCopiaGoogle>("pdf");
  const [confirmou, confirmar] = useState(false);
  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
  }, []);
  const escolha = situacao.tipo === "escolha" ? situacao : null;
  const proibido = escolha && !escolha.podeBaixar;
  return (
    <Dialogo
      ref={dialogo}
      aria-label="Guardar arquivo do Google Drive"
      acionador={acionador}
      onClose={fechar}
    >
      <DialogoCabecalho>
        <h2>Guardar arquivo do Google Drive</h2>
      </DialogoCabecalho>
      <DialogoCorpo>
        <p>{nome}</p>
        <p>Vincular acompanha o original no Google Drive e precisa de acesso à conta conectada.</p>
        <p>Copiar guarda uma versão no seu Drive. Alterações no original não mudam a cópia.</p>
        {situacao.tipo === "carregando" && <p role="status">Conferindo o arquivo…</p>}
        {escolha &&
          (proibido ? (
            <p role="alert">O dono deste arquivo não permite baixá-lo. Você pode vinculá-lo.</p>
          ) : (
            <>
              {destinos}
              {escolha.documentoGoogle && (
                <fieldset>
                  <legend>Formato da cópia</legend>
                  <label htmlFor={`${id}-pdf`}>
                    <input
                      id={`${id}-pdf`}
                      type="radio"
                      name={`${id}-formato`}
                      checked={formato === "pdf"}
                      onChange={() => escolherFormato("pdf")}
                    />{" "}
                    PDF
                  </label>{" "}
                  <label htmlFor={`${id}-editavel`}>
                    <input
                      id={`${id}-editavel`}
                      type="radio"
                      name={`${id}-formato`}
                      checked={formato === "editavel"}
                      onChange={() => escolherFormato("editavel")}
                    />{" "}
                    Editável
                  </label>
                </fieldset>
              )}
              <p>
                Se esta conta for de uma organização, confira se você pode trazer este arquivo para
                sua área pessoal. Quando não conseguimos verificar a conta, este mesmo cuidado é
                necessário.
              </p>
              <label htmlFor={`${id}-confirmacao`}>
                <input
                  id={`${id}-confirmacao`}
                  type="checkbox"
                  checked={confirmou}
                  onChange={(evento) => confirmar(evento.currentTarget.checked)}
                />{" "}
                Confirmo que posso guardar uma cópia na minha área pessoal.
              </label>
            </>
          ))}
        {situacao.tipo === "enviando" && <p role="status">Solicitando a cópia…</p>}
        {situacao.tipo === "copiando" && (
          <p role="status">Copiando arquivo… Você pode fechar esta janela.</p>
        )}
        {situacao.tipo === "pronta" && <p role="status">Cópia pronta no seu Drive.</p>}
        {situacao.tipo === "erro" && (
          <p role="alert">
            {situacao.mensagem ?? "Não foi possível conferir o arquivo. Tente de novo."}
          </p>
        )}
        {situacao.tipo === "falhou" && (
          <p role="alert">
            {situacao.mensagem ??
              (situacao.motivo === "download_proibido"
                ? "O dono deste arquivo não permite baixá-lo. Você pode vinculá-lo."
                : situacao.motivo === "exportacao_grande"
                  ? "A exportação do Google ultrapassa 10 MB. Você pode vincular o original."
                  : "Não foi possível copiar o arquivo. Tente de novo.")}
          </p>
        )}
      </DialogoCorpo>
      <DialogoRodape>
        <Botao variante="contorno" onClick={() => dialogo.current?.close()}>
          Fechar
        </Botao>
        {vincular && (escolha || situacao.tipo === "falhou") && (
          <Botao
            variante="contorno"
            onClick={() => {
              dialogo.current?.close();
              vincular();
            }}
          >
            Vincular arquivo
          </Botao>
        )}
        {escolha && !proibido && (
          <Botao
            disabled={!confirmou || destinoInvalido}
            onClick={() =>
              copiar({
                formato: escolha.documentoGoogle ? formato : "original",
                confirmouOrganizacao: true,
              })
            }
          >
            Guardar cópia
          </Botao>
        )}
        {(situacao.tipo === "erro" || situacao.tipo === "falhou") && (
          <Botao onClick={tentarNovamente}>Tentar de novo</Botao>
        )}
      </DialogoRodape>
    </Dialogo>
  );
}
