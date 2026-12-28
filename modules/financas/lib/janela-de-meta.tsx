/** Meta de economia e aporte. Nada aqui lança, paga ou muda saldo. */
import { formatarCentavos, formatarReais } from "@app/base/dinheiro";
import { useCliente } from "@app/cliente/interface";
import { Botao, Campo } from "@app/ui";
import { useId, useState } from "react";
import type { MetaLida } from "../contrato.ts";
import { lerValor, TAMANHO_DO_NOME_DA_META } from "../dominio.ts";
import { useEnvio } from "./envio.ts";
import type { Desfazivel } from "./janela.tsx";
import { Moldura } from "./moldura.tsx";
import { dataPorExtenso } from "./textos.ts";

const VOLTAR = { deleted: { seen: true, next: false } };

export function JanelaDaMeta({
  meta: atual,
  coberto,
  acionador,
  aoFechar,
  aoMudar,
}: {
  /** Nula: meta nova. */
  meta: MetaLida | null;
  coberto: boolean;
  acionador: HTMLElement;
  aoFechar: () => void;
  aoMudar: (desfazivel?: Desfazivel) => void;
}) {
  const base = useId();
  const [meta] = useState(atual);
  const { ids } = useCliente();
  const { enviar, enviando, falha, noAr } = useEnvio();
  const [novoId] = useState(() => ids.novo());
  const [nome, setNome] = useState(meta?.nome ?? "");
  const [alvo, setAlvo] = useState(meta ? formatarCentavos(meta.alvo) : "");
  const [prazo, setPrazo] = useState(meta?.prazo ?? "");
  const [conferido, setConferido] = useState(false);
  const centavos = lerValor(alvo);
  const faltas = {
    nome: nome.trim() ? undefined : "Diga o nome da meta.",
    alvo: centavos === null ? "Digite um valor maior que zero." : undefined,
    prazo: prazo ? undefined : "Escolha o prazo.",
  };

  async function salvar(fechar: () => void) {
    setConferido(true);
    if (faltas.nome || faltas.alvo || faltas.prazo) return;
    const novo = { name: nome.trim(), target_cents: centavos, due_on: prazo };
    const antes: Record<string, unknown> = meta
      ? { name: meta.nome, target_cents: meta.alvo, due_on: meta.prazo }
      : {};
    const changes = Object.fromEntries(
      Object.entries(novo)
        .filter(([campo, next]) => antes[campo] !== next)
        .map(([campo, next]) => [campo, meta ? { seen: antes[campo], next } : { next }]),
    );
    if (!Object.keys(changes).length) return fecharSemMudanca();
    const aplicou = await enviar(
      meta
        ? { command: "editarMeta", entity_id: meta.id, observed_version: meta.version, changes }
        : { command: "criarMeta", entity_id: novoId, observed_version: null, changes },
    );
    if (!aplicou) return;
    aoMudar();
    fechar();
  }

  async function excluirMeta(lida: MetaLida, fechar: () => void) {
    const comum = { entity_id: lida.id, observed_version: lida.version };
    if (!(await enviar({ command: "excluirMeta", ...comum, changes: {} }))) return;
    aoMudar({
      texto: "Meta excluída.",
      comando: {
        command: "restaurarMeta",
        entity_id: lida.id,
        observed_version: lida.version + 1,
        changes: VOLTAR,
      },
    });
    fechar();
  }

  async function excluirAporte(aporte: MetaLida["aportes"][number], fechar: () => void) {
    const comum = { entity_id: aporte.id, observed_version: aporte.version };
    if (!(await enviar({ command: "excluirAporte", ...comum, changes: {} }))) return;
    aoMudar({
      texto: "Aporte excluído.",
      comando: {
        command: "restaurarAporte",
        entity_id: aporte.id,
        observed_version: aporte.version + 1,
        changes: VOLTAR,
      },
    });
    fechar();
  }

  let fecharDaMoldura = () => {};
  let fecharSemMudanca = () => {};
  return (
    <Moldura
      coberto={coberto}
      titulo={meta ? "Editar meta" : "Nova meta"}
      acionador={acionador}
      noAr={noAr}
      aoFechar={aoFechar}
      aoEnviar={() => void salvar(fecharDaMoldura)}
      rodape={(fechar, salvo) => {
        fecharDaMoldura = salvo;
        fecharSemMudanca = fechar;
        return (
          <>
            {meta && (
              <Botao
                variante="texto"
                disabled={enviando}
                onClick={() => void excluirMeta(meta, salvo)}
              >
                Excluir meta
              </Botao>
            )}
            <Botao variante="texto" onClick={fechar}>
              Cancelar
            </Botao>
            <Botao type="submit" variante="principal" carregando={enviando}>
              Salvar
            </Botao>
          </>
        );
      }}
    >
      <div className="financas-campos">
        <Campo
          id={`${base}-nome`}
          rotulo="Nome da meta"
          maxLength={TAMANHO_DO_NOME_DA_META}
          autoComplete="off"
          value={nome}
          erro={conferido ? faltas.nome : undefined}
          onChange={(evento) => setNome(evento.currentTarget.value)}
        />
        <Campo
          id={`${base}-alvo`}
          rotulo="Valor da meta em R$"
          inputMode="decimal"
          autoComplete="off"
          value={alvo}
          erro={conferido ? faltas.alvo : undefined}
          onChange={(evento) => setAlvo(evento.currentTarget.value)}
        />
        <Campo
          id={`${base}-prazo`}
          rotulo="Prazo"
          type="date"
          value={prazo}
          erro={conferido ? faltas.prazo : undefined}
          onChange={(evento) => setPrazo(evento.currentTarget.value)}
        />
        {meta && meta.aportes.length > 0 && (
          <>
            <h3>Aportes</h3>
            <ul className="metas-aportes">
              {meta.aportes.map((aporte) => (
                <li key={aporte.id}>
                  <span>
                    {formatarReais(aporte.valor)} em {dataPorExtenso(aporte.dia)}
                  </span>
                  <Botao
                    variante="texto"
                    disabled={enviando}
                    aria-label={`Excluir o aporte de ${dataPorExtenso(aporte.dia)}`}
                    onClick={() => void excluirAporte(aporte, fecharDaMoldura)}
                  >
                    Excluir
                  </Botao>
                </li>
              ))}
            </ul>
          </>
        )}
        {falha && (
          <p role="alert" className="erro">
            {falha}
          </p>
        )}
      </div>
    </Moldura>
  );
}

export function JanelaDoAporte({
  meta,
  coberto,
  hoje,
  acionador,
  aoFechar,
  aoMudar,
}: {
  meta: MetaLida;
  coberto: boolean;
  hoje: string;
  acionador: HTMLElement;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const base = useId();
  const { ids } = useCliente();
  const { enviar, enviando, falha, noAr } = useEnvio();
  const [novoId] = useState(() => ids.novo());
  const [valor, setValor] = useState("");
  const [dia, setDia] = useState(hoje);
  const [conferido, setConferido] = useState(false);
  const centavos = lerValor(valor);
  const faltas = {
    valor: centavos === null ? "Digite um valor maior que zero." : undefined,
    dia: dia && dia <= hoje ? undefined : "Escolha um dia até hoje.",
  };

  async function salvar(fechar: () => void) {
    setConferido(true);
    if (faltas.valor || faltas.dia) return;
    const aplicou = await enviar({
      command: "registrarAporte",
      entity_id: novoId,
      observed_version: null,
      changes: {
        goal_id: { next: meta.id },
        amount_cents: { next: centavos },
        contributed_on: { next: dia },
      },
    });
    if (!aplicou) return;
    aoMudar();
    fechar();
  }

  let fecharDaMoldura = () => {};
  return (
    <Moldura
      coberto={coberto}
      titulo="Registrar aporte"
      acionador={acionador}
      noAr={noAr}
      aoFechar={aoFechar}
      aoEnviar={() => void salvar(fecharDaMoldura)}
      rodape={(fechar, salvo) => {
        fecharDaMoldura = salvo;
        return (
          <>
            <Botao variante="texto" onClick={fechar}>
              Cancelar
            </Botao>
            <Botao type="submit" variante="principal" carregando={enviando}>
              Registrar
            </Botao>
          </>
        );
      }}
    >
      <div className="financas-campos">
        <p>É só um registro em {meta.nome}: nenhum dinheiro é movido e o saldo não muda.</p>
        <Campo
          id={`${base}-valor`}
          rotulo="Valor do aporte em R$"
          inputMode="decimal"
          autoComplete="off"
          value={valor}
          erro={conferido ? faltas.valor : undefined}
          onChange={(evento) => setValor(evento.currentTarget.value)}
        />
        <Campo
          id={`${base}-dia`}
          rotulo="Dia"
          type="date"
          max={hoje}
          value={dia}
          erro={conferido ? faltas.dia : undefined}
          onChange={(evento) => setDia(evento.currentTarget.value)}
        />
        {falha && (
          <p role="alert" className="erro">
            {falha}
          </p>
        )}
      </div>
    </Moldura>
  );
}
