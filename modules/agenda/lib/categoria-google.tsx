/** A categoria local de um compromisso do Google. Sem internet, só se lê, e a tela diz por quê. */
import type { Fuso } from "@app/base/tempo";
import { CampoEscolha } from "@app/ui";
import type { Categoria } from "../dominio.ts";
import { GOOGLE_SEM_INTERNET, useAgendaNoMac } from "./no-mac.tsx";

export function CategoriaDoGoogle({
  id,
  categoria,
  ocupada,
  fuso,
  aoMudar,
}: {
  id: string;
  categoria: Categoria;
  ocupada: boolean;
  fuso: Fuso;
  aoMudar: (proxima: Categoria) => void;
}) {
  const { semInternet, copiadoEm } = useAgendaNoMac();
  return (
    <>
      <CampoEscolha
        id={id}
        rotulo="Categoria"
        value={categoria}
        disabled={semInternet || ocupada}
        aria-describedby={semInternet ? `${id}-leitura` : undefined}
        onChange={(e) => aoMudar(e.currentTarget.value as Categoria)}
      >
        <option value="meetings">Reuniões</option>
        <option value="work">Trabalho</option>
        <option value="study">Estudos</option>
        <option value="personal">Pessoal</option>
      </CampoEscolha>
      {semInternet && (
        <p id={`${id}-leitura`}>
          {GOOGLE_SEM_INTERNET}
          {copiadoEm &&
            ` Cópia de ${new Intl.DateTimeFormat("pt-BR", {
              dateStyle: "long",
              timeStyle: "short",
              timeZone: fuso,
            }).format(new Date(copiadoEm))}.`}
        </p>
      )}
    </>
  );
}
