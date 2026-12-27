/** O que o bloco do Painel e a tela Hábitos desenham igual. */
import type { DiaCivil } from "@app/base/tempo";
import { Botao, Icone, TelaEstado } from "@app/ui";
import type { Dia, HabitoNaRotina } from "../dominio.ts";
import { ICONE, nomeDoDia } from "./textos.ts";

export const TITULO = "Hábitos";
export const ENDERECO = "/habitos";

export type Marcar = (id: string, dia: DiaCivil, marcado: boolean) => void;

const SITUACOES = {
  marcado: "marcado",
  livre: "sem marca",
  pausado: "pausado",
  futuro: "ainda não chegou",
  antes: "antes do hábito",
} as const;

/** A marca se percebe pela forma: check, mais, menos, pausa ou nada. O texto diz o mesmo. */
function Circulo({ situacao, ehHoje }: { situacao: Dia["situacao"]; ehHoje: boolean }) {
  const desenho = situacao === "livre" ? (ehHoje ? "hoje" : "passado") : situacao;
  return (
    <span className={`habito-circulo habito-circulo--${desenho}`} aria-hidden="true">
      {desenho === "marcado" && <Icone nome="marcado" tamanho={18} />}
      {desenho === "hoje" && <Icone nome="mais" tamanho={16} />}
      {desenho === "passado" && <Icone nome="menos" tamanho={14} />}
      {desenho === "pausado" && <Icone nome="pausa" tamanho={14} />}
    </span>
  );
}

/** Marcado ou livre é um botão; o resto é só o que se vê, com o texto para quem não vê. */
export function CaixaDoDia({
  habito,
  dia,
  hoje,
  podeMudar,
  marcar,
}: {
  habito: HabitoNaRotina;
  dia: Dia;
  hoje: DiaCivil;
  podeMudar: boolean;
  marcar: Marcar;
}) {
  const marcado = dia.situacao === "marcado";
  const nome = `${habito.nome}, ${nomeDoDia(dia.dia)}${dia.dia === hoje ? ", hoje" : ""}`;
  const circulo = <Circulo situacao={dia.situacao} ehHoje={dia.dia === hoje} />;
  if (!podeMudar || (!marcado && dia.situacao !== "livre")) {
    return (
      <span className="habito-caixa">
        {circulo}
        <span className="leitor">
          {nome}: {SITUACOES[dia.situacao]}
        </span>
      </span>
    );
  }
  return (
    <button
      type="button"
      className="habito-caixa"
      aria-label={nome}
      aria-pressed={marcado}
      onClick={() => marcar(habito.id, dia.dia, !marcado)}
    >
      {circulo}
    </button>
  );
}

export function IconeDoHabito({ habito }: { habito: Pick<HabitoNaRotina, "icone"> }) {
  return (
    <span className={`habito-icone habito-icone--${habito.icone}`}>
      <Icone nome={ICONE[habito.icone].desenho} tamanho={20} />
    </span>
  );
}

const SEM_ACESSO = "Este acesso não permite ver os hábitos.";
const SEM_CARGA = "Não foi possível carregar os hábitos.";

export function SemLeitura({
  titulo,
  semPermissao,
  tentarDeNovo,
}: {
  titulo: string;
  semPermissao: boolean;
  tentarDeNovo: () => void;
}) {
  return (
    <TelaEstado
      titulo={titulo}
      descricao={semPermissao ? SEM_ACESSO : SEM_CARGA}
      icone={semPermissao ? "permissao" : "erro"}
    >
      {!semPermissao && (
        <Botao variante="contorno" onClick={tentarDeNovo}>
          Tentar de novo
        </Botao>
      )}
    </TelaEstado>
  );
}

export function Avisos({
  falha,
  desatualizado,
  tentarDeNovo,
}: {
  falha: string | null;
  desatualizado: boolean;
  tentarDeNovo: () => void;
}) {
  if (falha) {
    return (
      <p role="alert" className="erro">
        {falha}
      </p>
    );
  }
  if (!desatualizado) return null;
  return (
    <p role="status" className="habitos-desatualizados">
      Não foi possível atualizar.
      <Botao variante="texto" onClick={tentarDeNovo}>
        Tentar de novo
      </Botao>
    </p>
  );
}
