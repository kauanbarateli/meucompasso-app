import { Grupo, Icone } from "@app/ui";
import { type CenaDaPasta, cenasDaPasta } from "../contrato.ts";
import aurora from "./gravuras/aurora-projetos.svg";
import baleia from "./gravuras/baleia-projetos.svg";
import baloes from "./gravuras/baloes-projetos.svg";
import casario from "./gravuras/casario-projetos.svg";
import dunas from "./gravuras/dunas-projetos.svg";
import farol from "./gravuras/farol-projetos.svg";
import garca from "./gravuras/garca-projetos.svg";
import trem from "./gravuras/trem-projetos.svg";
import "./capa-gravuras.css";

const nomes = {
  farol: "Farol",
  dunas: "Dunas",
  aurora: "Aurora",
  trem: "Trem",
  garca: "Garça",
  baloes: "Balões",
  casario: "Casario",
  baleia: "Baleia",
} satisfies Record<CenaDaPasta, string>;
const gravuras = { farol, dunas, aurora, trem, garca, baloes, casario, baleia };

export function gravuraDaPasta(cena: CenaDaPasta) {
  const imagem = gravuras[cena];
  return typeof imagem === "string" ? imagem : imagem.src;
}

export function CapasDaPasta({
  cena,
  temFoto,
  escolher,
}: {
  cena: CenaDaPasta | null;
  temFoto: boolean;
  escolher: (cena: CenaDaPasta | null) => void;
}) {
  return (
    <Grupo className="projetos-gravuras">
      <legend>Capa</legend>
      <div className="projetos-gravuras-lista">
        {cenasDaPasta.map((codigo) => (
          <button
            type="button"
            key={codigo}
            aria-pressed={cena === codigo}
            onClick={() => escolher(cena === codigo ? null : codigo)}
          >
            <img alt="" src={gravuraDaPasta(codigo)} />
            {cena === codigo && <Icone nome="concluido" tamanho={16} />}
            {nomes[codigo]}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="projetos-gravuras-padrao"
        aria-pressed={!cena}
        onClick={() => escolher(null)}
      >
        {!cena && <Icone nome="concluido" tamanho={16} />}
        {temFoto ? "Foto guardada" : "Pasta padrão"}
      </button>
    </Grupo>
  );
}
