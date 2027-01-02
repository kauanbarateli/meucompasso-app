/** No projeto: escolher o tipo e depois o registro. */
import { useCliente } from "@app/cliente/interface";
import { Botao, CampoEscolha, Esqueleto } from "@app/ui";
import { useId, useState } from "react";
import { useRegistros } from "./consultar.ts";
import { useEnvio } from "./envio.ts";
import { Moldura } from "./janelas.tsx";
import { useProjetosNoMac } from "./no-mac.tsx";
import { AvisoDeFalha } from "./pecas.tsx";

const labels = new Map([
  ["curso", "Curso"],
  ["compromisso", "Compromisso"],
  ["nota", "Nota"],
  ["livro", "Livro"],
  ["serie", "Série"],
  ["filme", "Filme"],
]);

export function JanelaDeVincular({
  projeto,
  acionador,
  aoFechar,
  aoLigar,
}: {
  projeto: string;
  acionador: HTMLElement;
  aoFechar: () => void;
  aoLigar: () => void;
}) {
  const base = useId();
  const local = useProjetosNoMac();
  const [tipo, setTipo] = useState<string | null>(null);
  const [escolhido, setEscolhido] = useState("");
  const { lido, erro, reler } = useRegistros(projeto, tipo);
  const { enviar, enviando, falha, noAr } = useEnvio();
  const { ids } = useCliente();
  const atual = tipo ?? lido?.tipo ?? "";
  const label = local ? labels.get(atual) : undefined;
  const carregado = lido?.tipo === atual ? lido : null;

  async function ligar(fechar: () => void) {
    if (!escolhido || !carregado) return;
    const recibo = await enviar({
      command: "vincularRegistro",
      entity_id: ids.novo(),
      observed_version: null,
      changes: {
        project: { next: projeto },
        kind: { next: atual },
        target: { next: escolhido },
      },
    });
    if (!recibo) return reler();
    aoLigar();
    fechar();
  }

  return (
    <Moldura
      titulo="Vincular ao projeto"
      acionador={acionador}
      noAr={noAr}
      aoFechar={aoFechar}
      aoEnviar={(fechar) => void ligar(fechar)}
      rodape={(fechar) => (
        <>
          <Botao variante="suave" onClick={fechar}>
            Cancelar
          </Botao>
          <Botao type="submit" disabled={!escolhido} carregando={enviando}>
            Vincular
          </Botao>
        </>
      )}
    >
      {erro ? (
        <AvisoDeFalha texto="Não foi possível ler o que dá para vincular." tentar={reler} />
      ) : !lido ? (
        <Esqueleto rotulo="Carregando…" />
      ) : (
        <>
          {(!local || lido.tipos.length > 1) && (
            <CampoEscolha
              id={`${base}-tipo`}
              rotulo="Tipo"
              value={atual}
              onChange={(evento) => {
                setTipo(evento.currentTarget.value);
                setEscolhido("");
              }}
            >
              {lido.tipos.map((um) => (
                <option key={um.tipo} value={um.tipo}>
                  {um.titulo}
                </option>
              ))}
            </CampoEscolha>
          )}
          {!carregado ? (
            <Esqueleto rotulo="Carregando…" />
          ) : carregado.registros.length === 0 ? (
            <p className="projetos-vazio">Nada deste tipo para vincular.</p>
          ) : (
            <CampoEscolha
              id={`${base}-registro`}
              rotulo={label ?? "Registro"}
              value={escolhido}
              onChange={(evento) => setEscolhido(evento.currentTarget.value)}
            >
              <option value="">Escolha um registro</option>
              {carregado.registros.map((registro) => (
                <option key={registro.id} value={registro.id} disabled={registro.ligado}>
                  {[registro.titulo, registro.situacao, registro.ligado && "já vinculado"]
                    .filter(Boolean)
                    .join(" · ")}
                </option>
              ))}
            </CampoEscolha>
          )}
        </>
      )}
      {falha && (
        <p role="alert" className="erro">
          {falha}
        </p>
      )}
    </Moldura>
  );
}
