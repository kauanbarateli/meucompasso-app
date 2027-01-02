/** O bloco "Projetos" do Painel: a mesma leitura e a mesma conta da tela. */
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { Bloco, Botao, Esqueleto, Icone } from "@app/ui";
import { useState } from "react";
import { useProjetos } from "./consultar.ts";
import { useProjetosNoMac } from "./no-mac.tsx";
import { AvisoDeFalha, Cartao } from "./pecas.tsx";
import { ENDERECO } from "./tela.tsx";

const NO_BLOCO = 3;
const TITULO = "Projetos";
/** O cartão mostra nome e progresso: a virada do dia não muda nenhum dos dois. */
const NO_PAINEL = { mudaComDia: false };

export function ProjetosDoPainel() {
  const { dados, erro, tentarDeNovo } = useProjetos(NO_PAINEL);
  const [pastaAberta, definirPastaAberta] = useState<string | null>(null);
  const { navegacao } = useCliente();
  const local = useProjetosNoMac();
  function abrir(id?: string) {
    if (local) return local.abrir(id ?? null);
    // O parâmetro vai junto: a tela o lê quando nasce, e o roteador do site não o apaga depois.
    navegacao.irPara(id ? `${ENDERECO}?projeto=${id}` : ENDERECO);
  }
  const semPermissao = erro instanceof FalhaDeDados && erro.codigo === "sem_permissao";
  const ativos = dados?.projetos.filter((projeto) => !projeto.arquivado) ?? [];
  return (
    <Bloco
      titulo={TITULO}
      icone="pastas"
      className="projetos-do-painel"
      acao={
        <Botao
          variante="suave"
          className="botao-icone"
          aria-label="Abrir projetos"
          onClick={() => abrir()}
        >
          <Icone nome="seta-diagonal" tamanho={17} />
        </Botao>
      }
    >
      {erro && (
        <AvisoDeFalha
          texto={
            semPermissao && !local
              ? "Esta conta não pode ver os projetos aqui."
              : "Não foi possível atualizar."
          }
          tentar={() => void tentarDeNovo()}
        />
      )}
      {!dados || semPermissao ? (
        !erro && (
          <Esqueleto
            rotulo="Carregando projetos…"
            modelo={<p className="projetos-vazio">Nenhum projeto em andamento.</p>}
          />
        )
      ) : ativos.length === 0 ? (
        <div className="projetos-vazio">
          <p>Nenhum projeto em andamento.</p>
          <Botao variante="suave" onClick={() => abrir()}>
            Ver projetos
          </Botao>
        </div>
      ) : (
        <ul className="projetos-cartoes projetos-cartoes--painel">
          {ativos.slice(0, NO_BLOCO).map((projeto) => (
            <li key={projeto.id}>
              <Cartao
                projeto={projeto}
                aoAbrir={abrir}
                aberto={pastaAberta === projeto.id}
                definirPastaAberta={definirPastaAberta}
              />
            </li>
          ))}
        </ul>
      )}
    </Bloco>
  );
}

/** O registro leva a leitura que o Painel acompanha sem conhecer projetos. */
function useLeituraDoBloco() {
  const { dados, demorado, tentarDeNovo, atualizadoEm } = useProjetos(NO_PAINEL);
  return { disponivel: Boolean(dados), fuso: null, demorado, tentarDeNovo, atualizadoEm };
}

export const blocoDeProjetos = {
  id: "projetos",
  titulo: TITULO,
  Bloco: ProjetosDoPainel,
  // No quadro 3-418, na terceira linha da coluna larga.
  lugar: { coluna: "larga" as const, ordem: 3 },
  acompanhamento: { consulta: "projetos", useLeitura: useLeituraDoBloco },
};
