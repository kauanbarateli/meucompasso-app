"use client";

import {
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
  Radio,
  Selecao,
} from "@app/ui";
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
  conta,
  pasta,
  situacao,
  acionador,
  fechar,
  vincular,
  copiar,
  tentarNovamente,
  verPasta,
  escolhaInicial = true,
  destinos,
  destinoInvalido = false,
}: {
  nome: string;
  conta?: string | undefined;
  pasta?: string | undefined;
  situacao: SituacaoDaCopiaGoogle;
  acionador: HTMLElement | null;
  fechar: () => void;
  vincular?: (() => void) | undefined;
  copiar: (entrada: { formato: FormatoDaCopiaGoogle; confirmouOrganizacao: true }) => void;
  tentarNovamente: () => void;
  verPasta?: (() => void) | undefined;
  escolhaInicial?: boolean;
  destinos?: ReactNode;
  destinoInvalido?: boolean;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const tituloDaCopia = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const [formato, escolherFormato] = useState<FormatoDaCopiaGoogle>("pdf");
  const [confirmou, confirmar] = useState(false);
  const [escolhendo, definirEscolhendo] = useState(escolhaInicial);
  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
  }, []);
  useEffect(() => {
    if (!escolhendo) tituloDaCopia.current?.focus();
  }, [escolhendo]);
  const escolha = situacao.tipo === "escolha" ? situacao : null;
  const proibido = escolha && !escolha.podeBaixar;
  return (
    <Dialogo
      className={`conexoes-dialogo${!escolhendo && situacao.tipo === "pronta" ? " conexoes-dialogo--pronta" : ""}`}
      ref={dialogo}
      aria-label={escolhendo ? "Adicionar arquivo" : "Guardar arquivo do Google Drive"}
      acionador={acionador}
      onClose={fechar}
    >
      {escolhendo ? (
        <>
          <DialogoCabecalho>
            <h2>Adicionar arquivo</h2>
            <Botao
              variante="texto"
              className="botao-icone dialogo-fechar"
              aria-label="Fechar"
              onClick={() => dialogo.current?.close()}
            >
              <Icone nome="fechar" />
            </Botao>
          </DialogoCabecalho>
          <DialogoCorpo>
            <p>Escolha como trazer o arquivo do Google Drive.</p>
            <Botao
              variante="texto"
              className="conexoes-escolha"
              onClick={() => definirEscolhendo(false)}
            >
              <Icone nome="copiar" /> Guardar uma cópia <Icone nome="avancar" />
            </Botao>
            {vincular && (
              <Botao
                variante="texto"
                className="conexoes-escolha"
                onClick={() => {
                  dialogo.current?.close();
                  vincular();
                }}
              >
                <Icone nome="vinculo" /> Vincular o arquivo original <Icone nome="avancar" />
              </Botao>
            )}
          </DialogoCorpo>
        </>
      ) : (
        <>
          <DialogoCabecalho>
            <h2 ref={tituloDaCopia} tabIndex={-1}>
              {situacao.tipo === "pronta" ? nome : "Guardar arquivo do Google Drive"}
            </h2>
            {situacao.tipo === "pronta" && (
              <Botao
                variante="texto"
                className="botao-icone dialogo-fechar"
                aria-label="Fechar"
                onClick={() => dialogo.current?.close()}
              >
                <Icone nome="fechar" />
              </Botao>
            )}
          </DialogoCabecalho>
          <DialogoCorpo>
            {situacao.tipo === "pronta" ? (
              <p>
                {pasta ?? "Pasta indisponível"} · Cópia{conta ? ` · ${conta}` : ""}
              </p>
            ) : (
              <>
                <p>{nome}</p>
                <p>
                  Vincular acompanha o original no Google Drive e precisa de acesso à conta
                  conectada.
                </p>
                <p>
                  Copiar guarda uma versão no seu Drive. Alterações no original não mudam a cópia.
                </p>
              </>
            )}
            {situacao.tipo === "carregando" && <p role="status">Conferindo o arquivo…</p>}
            {escolha &&
              (proibido ? (
                <p role="alert">O dono deste arquivo não permite baixá-lo. Você pode vinculá-lo.</p>
              ) : (
                <>
                  {destinos}
                  {escolha.documentoGoogle && (
                    <fieldset className="conexoes-formato">
                      <legend>Formato da cópia</legend>
                      <Radio
                        id={`${id}-pdf`}
                        name={`${id}-formato`}
                        rotulo="PDF"
                        superficie="janela"
                        checked={formato === "pdf"}
                        onChange={() => escolherFormato("pdf")}
                      />
                      <Radio
                        id={`${id}-editavel`}
                        name={`${id}-formato`}
                        rotulo="Editável"
                        superficie="janela"
                        checked={formato === "editavel"}
                        onChange={() => escolherFormato("editavel")}
                      />
                    </fieldset>
                  )}
                  <p>
                    Se esta conta for de uma organização, confira se você pode trazer este arquivo
                    para sua área pessoal. Quando não conseguimos verificar a conta, este mesmo
                    cuidado é necessário.
                  </p>
                  <Selecao
                    id={`${id}-confirmacao`}
                    superficie="janela"
                    rotulo="Confirmo que posso guardar uma cópia na minha área pessoal."
                    checked={confirmou}
                    onChange={(evento) => confirmar(evento.currentTarget.checked)}
                  />
                </>
              ))}
            {situacao.tipo === "enviando" && <p role="status">Solicitando a cópia…</p>}
            {situacao.tipo === "copiando" && (
              <p role="status">Copiando arquivo… Você pode fechar esta janela.</p>
            )}
            {situacao.tipo === "pronta" && (
              <>
                <p role="status">Cópia pronta no seu Drive.</p>
                <p>A cópia preserva a versão escolhida.</p>
              </>
            )}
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
              {situacao.tipo === "pronta" ? "Voltar" : "Fechar"}
            </Botao>
            {situacao.tipo === "pronta" && verPasta && (
              <Botao
                onClick={() => {
                  dialogo.current?.close();
                  verPasta();
                }}
              >
                Ver pasta
              </Botao>
            )}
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
        </>
      )}
    </Dialogo>
  );
}
