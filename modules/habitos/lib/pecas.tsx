/** O que o bloco do Painel e a tela Hábitos desenham igual. */
import type { DiaCivil } from "@app/base/tempo";
import { Botao, Icone, TelaEstado } from "@app/ui";
import { useEffect, useRef, useState } from "react";
import type { Dia, HabitoNaRotina } from "../dominio.ts";
import { ICONE, nomeDoDia } from "./textos.ts";
import type { Pendencia } from "./usar-rotina.ts";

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

const ORIGENS = {
  manual: "marcado",
  estudo: "marcado pelo estudo",
  ambos: "marcado à mão e pelo estudo",
} as const;

/**
 * A marca se percebe pela forma: check, mais, menos, pausa ou nada. O estudo troca o check pelo
 * capelo, e com as duas origens o capelo vai num selo ao lado do check. O dia fora dos escolhidos,
 * sem marca, tem o contorno tracejado. O texto diz o mesmo.
 */
function Circulo({
  situacao,
  origem,
  ehHoje,
  fora,
}: {
  situacao: Dia["situacao"];
  origem: Dia["origem"];
  ehHoje: boolean;
  fora: boolean;
}) {
  const vazio = situacao === "livre" || situacao === "futuro";
  const desenho =
    fora && vazio ? "fora" : situacao === "livre" ? (ehHoje ? "hoje" : "passado") : situacao;
  return (
    <span className={`habito-circulo habito-circulo--${desenho}`} aria-hidden="true">
      {desenho === "marcado" && (
        <Icone nome={origem === "estudo" ? "capelo" : "marcado"} tamanho={18} />
      )}
      {origem === "ambos" && (
        <span className="habito-selo">
          <Icone nome="capelo" tamanho={14} />
        </span>
      )}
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
  aoEstudo,
  marcar,
}: {
  habito: HabitoNaRotina;
  dia: Dia;
  hoje: DiaCivil;
  podeMudar: boolean;
  aoEstudo?: (acionador: HTMLElement) => void;
  marcar: Marcar;
}) {
  const marcado = dia.situacao === "marcado";
  // O clique age sobre a marca à mão: o que o estudo contou só sai desfazendo a sessão.
  const aMao = dia.origem === "manual" || dia.origem === "ambos";
  const nome = `${habito.nome}, ${nomeDoDia(dia.dia)}${dia.fora ? ", fora dos dias escolhidos" : ""}${
    dia.dia === hoje ? ", hoje" : ""
  }`;
  const circulo = (
    <Circulo
      situacao={dia.situacao}
      origem={dia.origem}
      ehHoje={dia.dia === hoje}
      fora={Boolean(dia.fora)}
    />
  );
  const dito = dia.origem ? ORIGENS[dia.origem] : SITUACOES[dia.situacao];
  if (!podeMudar || (!marcado && dia.situacao !== "livre")) {
    return (
      <span className="habito-caixa">
        {circulo}
        <span className="leitor">
          {nome}: {dito}
        </span>
      </span>
    );
  }
  return (
    <button
      type="button"
      className="habito-caixa"
      aria-label={
        dia.origem === "estudo"
          ? aoEstudo
            ? `${nome}: ${dito}. Ver registro de Estudos`
            : `${nome}: ${dito}. Marcar também à mão`
          : dia.origem === "ambos"
            ? `${nome}: ${dito}`
            : nome
      }
      aria-pressed={aMao}
      onClick={(evento) =>
        dia.origem === "estudo" && aoEstudo
          ? aoEstudo(evento.currentTarget)
          : marcar(habito.id, dia.dia, !aMao)
      }
    >
      {circulo}
    </button>
  );
}

/** Só aparece quando há dia contado pelo estudo na semana. */
export function LegendaDoEstudo({ habitos }: { habitos: readonly HabitoNaRotina[] }) {
  const ha = habitos.some(({ dias }) => dias.some(({ origem }) => origem && origem !== "manual"));
  if (!ha) return null;
  return (
    <p className="habitos-legenda">
      <Icone nome="capelo" tamanho={14} /> O capelo mostra o que o estudo contou. Com o check, o dia
      também foi marcado à mão.
    </p>
  );
}

/** Só aparece quando há hábito com dia fora dos escolhidos na semana. */
export function LegendaDosDias({ habitos }: { habitos: readonly HabitoNaRotina[] }) {
  if (!habitos.some(({ dias }) => dias.some(({ fora }) => fora))) return null;
  return (
    <p className="habitos-legenda">
      <span className="habito-circulo habito-circulo--fora" aria-hidden="true" /> Dia fora dos
      escolhidos. A marca nele conta como extra.
    </p>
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

interface Resolver {
  tentar: (chave: string) => void;
  descartar: (chave: string) => void;
}

/** Uma linha por marca sem confirmação que não tem botão no dia. Descartar pede confirmação. */
function ItemPendente({ item, tentar, descartar }: { item: Pendencia } & Resolver) {
  const [perguntando, setPerguntando] = useState(false);
  const pergunta = useRef<HTMLButtonElement>(null);
  const pedido = useRef<HTMLButtonElement>(null);
  const jaPerguntou = useRef(false);
  // O foco acompanha a troca dos botões, e começa no que não apaga.
  useEffect(() => {
    if (perguntando) pergunta.current?.focus();
    else if (jaPerguntou.current) pedido.current?.focus();
    jaPerguntou.current = perguntando;
  }, [perguntando]);
  const dia = nomeDoDia(item.dia);
  const o = item.marcado ? `a marca de ${dia}` : `o desfazer de ${dia}`;
  const final = item.marcado ? "confirmada" : "confirmado";
  return (
    <li>
      <p>
        {item.arquivado
          ? `${item.nome} está arquivado, e ${o} não foi ${final}.`
          : `${o.charAt(0).toUpperCase()}${o.slice(1)} em ${item.nome} não foi ${final}.`}
        {item.motivo ? ` ${item.motivo}` : ""}
      </p>
      {perguntando ? (
        <>
          <p>
            {item.marcado
              ? "Descartar? A marca deixa de ser enviada."
              : "Descartar? A marca continua gravada."}
          </p>
          <Botao variante="contorno" onClick={() => descartar(item.chave)}>
            Descartar
          </Botao>
          <Botao ref={pergunta} variante="texto" onClick={() => setPerguntando(false)}>
            Voltar
          </Botao>
        </>
      ) : (
        <>
          {item.podeTentar && (
            <Botao variante="contorno" onClick={() => tentar(item.chave)}>
              Tentar de novo
            </Botao>
          )}
          <Botao ref={pedido} variante="texto" onClick={() => setPerguntando(true)}>
            {item.marcado ? "Descartar a marca" : "Descartar o desfazer"}
          </Botao>
        </>
      )}
    </li>
  );
}

export function Pendencias({
  itens,
  tentar,
  descartar,
  devolverFoco,
}: { itens: readonly Pendencia[]; devolverFoco?: () => void } & Resolver) {
  // A tela tem um título estável mesmo quando a última linha desaparece.
  // No bloco do Painel o foco permanece na posição original.
  const aqui = useRef<HTMLDivElement>(null);
  const ficando = (resolver: (chave: string) => void) => (chave: string) => {
    if (devolverFoco) devolverFoco();
    else aqui.current?.focus();
    resolver(chave);
  };
  return (
    <div ref={aqui} tabIndex={devolverFoco ? undefined : -1} className="habitos-pendencias">
      {itens.length > 0 && (
        <ul aria-label="Marcas sem confirmação">
          {itens.map((item) => (
            <ItemPendente
              key={item.chave}
              item={item}
              tentar={ficando(tentar)}
              descartar={ficando(descartar)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

export function Avisos({
  falha,
  desatualizado,
  tentarDeNovo,
  mudancas,
  devolverFoco,
}: {
  devolverFoco?: () => void;
  falha: string | null;
  desatualizado: boolean;
  tentarDeNovo: () => void;
  mudancas: { textos: readonly string[]; entendi: () => void };
}) {
  // Um aviso dispensado também leva o próprio botão embora.
  const aqui = useRef<HTMLDivElement>(null);
  return (
    <>
      <div ref={aqui} tabIndex={devolverFoco ? undefined : -1} className="habitos-pendencias">
        {mudancas.textos.length > 0 && (
          <div role="status" className="habitos-desatualizados">
            {mudancas.textos.map((texto) => (
              <span key={texto}>{texto}</span>
            ))}
            <Botao
              variante="texto"
              onClick={() => {
                if (devolverFoco) devolverFoco();
                else aqui.current?.focus();
                mudancas.entendi();
              }}
            >
              Entendi
            </Botao>
          </div>
        )}
      </div>
      <Situacao falha={falha} desatualizado={desatualizado} tentarDeNovo={tentarDeNovo} />
    </>
  );
}

function Situacao({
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
