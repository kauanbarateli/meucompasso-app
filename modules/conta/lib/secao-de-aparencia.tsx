import { Bloco, CampoEscolha } from "@app/ui";
import type { ReactNode } from "react";
import type { Aparencia } from "../dominio.ts";
import "./aparencia.css";

/** O armazenamento é responsabilidade da casca: só entrega escolhas confirmadas. */
export function SecaoDeAparencia({
  escolha,
  sistemaEscuro,
  sistemaReduzMovimento,
  sistemaReduzTransparencia,
  ocupada,
  erro,
  aoMudar,
  perfil,
  children,
}: {
  /** A linha "Perfil do painel", que é do Painel: a casca a entrega. */
  perfil?: ReactNode;
  escolha: Aparencia;
  sistemaEscuro: boolean;
  sistemaReduzMovimento: boolean;
  sistemaReduzTransparencia: boolean;
  ocupada: boolean;
  erro?: string | undefined;
  aoMudar: (escolha: Aparencia) => void;
  children?: ReactNode;
}) {
  return (
    <Bloco titulo="Aparência" icone="aparencia" className="conta-aparencia">
      {perfil}
      <div className="conta-aparencia-linha">
        <label htmlFor="aparencia-tema" aria-hidden="true">
          Tema
        </label>
        <CampoEscolha
          id="aparencia-tema"
          aria-label="Tema"
          rotulo="Tema"
          variante="linha"
          value={escolha.tema}
          disabled={ocupada}
          onChange={(e) => {
            const tema = e.currentTarget.value;
            if (tema === "sistema" || tema === "claro" || tema === "grafite")
              aoMudar({ ...escolha, tema });
          }}
        >
          <option value="sistema">Igual ao sistema · {sistemaEscuro ? "Grafite" : "Claro"}</option>
          <option value="claro">Claro</option>
          <option value="grafite">Grafite</option>
        </CampoEscolha>
      </div>
      <div className="conta-aparencia-linha">
        <label htmlFor="aparencia-transparencia" aria-hidden="true">
          Transparência
        </label>
        <CampoEscolha
          id="aparencia-transparencia"
          aria-label="Transparência"
          rotulo="Transparência"
          variante="linha"
          value={escolha.transparencia ? "ligada" : "desligada"}
          disabled={ocupada}
          onChange={(e) =>
            aoMudar({ ...escolha, transparencia: e.currentTarget.value === "ligada" })
          }
        >
          <option value="ligada">Ligada</option>
          <option value="desligada">Desligada</option>
        </CampoEscolha>
      </div>
      <div className="conta-aparencia-linha">
        <label htmlFor="aparencia-movimento" aria-hidden="true">
          Reduzir movimento
        </label>
        <CampoEscolha
          id="aparencia-movimento"
          aria-label="Reduzir movimento"
          rotulo="Reduzir movimento"
          variante="linha"
          value={escolha.reduzirMovimento ? "ligado" : "desligado"}
          disabled={ocupada}
          onChange={(e) =>
            aoMudar({ ...escolha, reduzirMovimento: e.currentTarget.value === "ligado" })
          }
        >
          <option value="ligado">Ligado</option>
          <option value="desligado">Desligado</option>
        </CampoEscolha>
      </div>
      {sistemaReduzTransparencia && <p>O sistema está usando superfícies sólidas.</p>}
      {sistemaReduzMovimento && <p>O sistema também reduz o movimento.</p>}
      {erro && <p role="alert">{erro}</p>}
      {children}
    </Bloco>
  );
}
