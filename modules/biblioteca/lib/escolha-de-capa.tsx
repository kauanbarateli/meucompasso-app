import { useCliente } from "@app/cliente/interface";
import { Botao } from "@app/ui";
import { useState } from "react";
import { type CapasAchadas, respostaCapas } from "../contrato.ts";
import { imagemDaCapa, useCapasDisponiveis } from "./capa-impressa.tsx";

type Opcao = CapasAchadas["capas"][number];

function OpcaoDeCapa({
  item,
  escolher,
  ocupado,
}: {
  item: Opcao;
  escolher: () => void;
  ocupado: boolean;
}) {
  const [estado, carregar] = useState<"espera" | "pronta" | "erro">("espera");
  const foto = imagemDaCapa(item.cover_id, item.preview);
  const nome = [item.title, item.author, item.year].filter(Boolean).join(" · ");
  if (!foto || estado === "erro") return <span>{nome} · Imagem indisponível</span>;
  return (
    <Botao
      variante="contorno"
      aria-label={`Escolher capa de ${nome}`}
      disabled={ocupado || estado !== "pronta"}
      onClick={escolher}
    >
      <img src={foto} alt="" onLoad={() => carregar("pronta")} onError={() => carregar("erro")} />
      <span>{nome}</span>
    </Botao>
  );
}

export function EscolhaDeCapa({
  titulo,
  autor,
  valor,
  mudar,
  atual,
  ocupado = false,
}: {
  titulo: string;
  autor: string;
  valor: number | null;
  mudar: (id: number | null) => void;
  atual?: string | null | undefined;
  ocupado?: boolean;
}) {
  const { dados } = useCliente();
  const disponivel = useCapasDisponiveis();
  const [buscando, buscar] = useState(false);
  const [opcoes, mostrar] = useState<{ chave: string; resposta: CapasAchadas }>();
  const [escolhida, escolher] = useState<Opcao>();
  const title = titulo.trim(),
    author = autor.trim();
  const chave = JSON.stringify([title, author]);
  const resultado = opcoes?.chave === chave ? opcoes.resposta : undefined;
  const foto = imagemDaCapa(valor, escolhida?.preview ?? atual);
  async function procurar() {
    if (!title || buscando) return;
    buscar(true);
    mostrar(undefined);
    try {
      const resposta = respostaCapas.parse(
        await dados.consultar("procurarCapas", { title, ...(author ? { author } : {}) }),
      );
      mostrar({ chave, resposta });
    } catch {
      mostrar({ chave, resposta: { situacao: "indisponivel", capas: [] } });
    } finally {
      buscar(false);
    }
  }
  if (!disponivel || opcoes?.resposta.situacao === "desligada") return null;
  return (
    <div className="biblioteca-escolha-capa">
      {valor && (
        <div className="biblioteca-capa-escolhida">
          {foto && (
            <img
              key={foto}
              alt="Capa escolhida"
              src={foto}
              onError={(e) => {
                e.currentTarget.hidden = true;
              }}
            />
          )}
          <Botao
            variante="texto"
            disabled={ocupado}
            onClick={() => {
              mudar(null);
              escolher(undefined);
            }}
          >
            Usar capa ilustrada
          </Botao>
        </div>
      )}
      <p>A busca envia o título e o autor à Open Library.</p>
      <Botao
        variante="contorno"
        carregando={buscando}
        disabled={ocupado || !title}
        onClick={() => void procurar()}
      >
        Buscar capas
      </Botao>
      <div role="status">
        {buscando
          ? "Buscando capas…"
          : resultado?.situacao === "indisponivel"
            ? "Não foi possível buscar as capas. Tente de novo."
            : resultado && resultado.capas.length === 0
              ? "Nenhuma capa encontrada."
              : null}
      </div>
      {resultado?.capas.map((item) => (
        <OpcaoDeCapa
          key={item.cover_id}
          item={item}
          ocupado={ocupado}
          escolher={() => {
            escolher(item);
            mudar(item.cover_id);
            mostrar(undefined);
          }}
        />
      ))}
    </div>
  );
}
