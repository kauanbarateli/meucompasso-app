import { Bloco, CampoEscolha } from "@app/ui";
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
}: {
  escolha: Aparencia;
  sistemaEscuro: boolean;
  sistemaReduzMovimento: boolean;
  sistemaReduzTransparencia: boolean;
  ocupada: boolean;
  erro?: string | undefined;
  aoMudar: (escolha: Aparencia) => void;
}) {
  return (
    <Bloco titulo="Aparência" icone="aparencia" className="conta-aparencia">
      <div className="conta-aparencia-linha">
        <span>Tema</span>
        <CampoEscolha
          id="aparencia-tema"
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
        <span>Transparência</span>
        <CampoEscolha
          id="aparencia-transparencia"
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
        <span>Reduzir movimento</span>
        <CampoEscolha
          id="aparencia-movimento"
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
    </Bloco>
  );
}
