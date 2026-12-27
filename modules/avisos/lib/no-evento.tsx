/** A antecedência de um evento próprio, na janela dele. Grava na hora da escolha. */
import { useCliente } from "@app/cliente/interface";
import { CampoEscolha, Esqueleto } from "@app/ui";
import { useCallback, useEffect, useId, useState } from "react";
import { type AvisoDoItem, respostaDoItem } from "../contrato.ts";
import { ANTECEDENCIAS_DE_COMPROMISSO } from "../dominio.ts";
import { useEnvio } from "./envio.ts";

const antes = (valor: string) => `${valor.split("_")[0]} minutos antes`;

export function AvisoNoEvento({ evento }: { evento: { id: string } }) {
  const campo = useId();
  const { dados: porta } = useCliente();
  const [dados, setDados] = useState<AvisoDoItem | null>(null);
  const [erro, setErro] = useState(false);
  const { enviar, enviando, falha } = useEnvio();
  const carregar = useCallback(async () => {
    try {
      const resposta = await porta.consultar("avisoDoItem", {
        tipo: "compromisso",
        id: evento.id,
      });
      setDados(respostaDoItem.parse(resposta));
      setErro(false);
    } catch {
      setErro(true);
    }
  }, [porta, evento.id]);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  if (erro && !dados) return <p role="status">Não foi possível carregar o aviso deste evento.</p>;
  if (!dados) return <Esqueleto rotulo="Carregando o aviso…" />;
  if (!dados.item) return null;

  const escolha = dados.escolha;
  const atual = escolha ? (escolha.antecedencia ?? "") : "padrao";

  async function mudar(valor: string) {
    const lead = valor || null;
    const feito = await enviar(
      escolha
        ? {
            command: "mudarAviso",
            entity_id: evento.id,
            observed_version: escolha.version,
            changes: { lead: { seen: escolha.antecedencia, next: lead } },
          }
        : {
            command: "marcarAviso",
            entity_id: evento.id,
            observed_version: null,
            changes: {
              item_type: { next: "compromisso" },
              lead: { next: lead },
              hour: { next: null },
            },
          },
    );
    if (feito) await carregar();
  }

  return (
    <>
      <CampoEscolha
        id={campo}
        rotulo="Avisar antes"
        value={atual}
        disabled={enviando}
        onChange={(mudanca) => void mudar(mudanca.currentTarget.value)}
      >
        <option value="padrao">
          Como nos Ajustes{dados.geral ? ` (${antes(dados.geral)})` : ""}
        </option>
        <option value="">Sem aviso</option>
        {ANTECEDENCIAS_DE_COMPROMISSO.map((valor) => (
          <option key={valor} value={valor}>
            {antes(valor)}
          </option>
        ))}
      </CampoEscolha>
      {!dados.ligado && <p>Avisos de compromissos desligados nos Ajustes.</p>}
      {falha && (
        <p role="alert" className="erro">
          {falha}
        </p>
      )}
    </>
  );
}
