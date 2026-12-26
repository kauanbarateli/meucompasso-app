/** O que o Mac entrega às telas: dados pela ponte, navegação, relógio e o estado da conexão. */
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { lerProduto } from "@app/base/produto";
import {
  type Cliente,
  navegarSemAvisoDeRascunho,
  ProvedorDoCliente,
  useCliente,
  useDiaDeHoje,
} from "@app/cliente/interface";
import { abrirDadosDoMac, canalDoApp, type FalhaDaPonte } from "@app/cliente/mac";
import { RodapeDaConta, useMinhaConta } from "@app/conta/interface";
import { Estrutura, type SecaoDeAjustes, type TelaRegistrada } from "@app/painel/interface";
import { esquecerEnvios, ProvedorDeTarefas } from "@app/tarefas/interface";
import { Botao, TelaEstado } from "@app/ui";
import { Component, type ReactNode, useEffect, useRef, useState } from "react";
import { SECOES, TELAS } from "./painel.ts";
import { relogioDoServico } from "./relogio.ts";
import "./casca.css";

const relogio = relogioDoServico();
const ids = criarGeradorDeIds({
  relogio,
  preencherComAleatorios: (bytes) => {
    crypto.getRandomValues(bytes as Uint8Array<ArrayBuffer>);
  },
});

/** As falhas que valem para o app inteiro. As demais ficam com a tela que pediu. */
function situacao(falha: FalhaDaPonte | null) {
  switch (falha?.codigo) {
    case "sem_internet":
      return {
        titulo: "Sem internet",
        descricao: "O que depende do serviço volta quando a conexão voltar.",
      };
    case "app_desatualizado":
      return { titulo: "Atualize o app", descricao: falha.mensagem };
    default:
      return null;
  }
}

/** Mudar de tela troca só o endereço: o pacote responde a mesma página em qualquer um. */
const navegacao = (): Cliente["navegacao"] => ({
  endereco: location.pathname,
  irPara(destino) {
    if (destino.startsWith("/")) history.pushState(null, "", destino);
    else navegarSemAvisoDeRascunho(() => location.assign("/"));
  },
  observar(aoMudar) {
    const atualizar = () => aoMudar(location.pathname);
    window.addEventListener("popstate", atualizar);
    return () => window.removeEventListener("popstate", atualizar);
  },
});

/** Recarrega do começo: nada da conta que estava na tela fica em memória. */
function sairDaPagina() {
  esquecerEnvios();
  navegarSemAvisoDeRascunho(() => location.assign("/"));
}

/**
 * Sessão recusada cobre a tela sem descartar o que está escrito. Quem a descobre de novo é uma
 * resposta do serviço, e o app só responde à conta a que a tela está presa. A entrada de verdade,
 * pelo navegador do sistema, é de MC02-02.
 */
function AvisoDaSessao({ conferir }: { conferir: () => void }) {
  const aviso = useRef<HTMLDialogElement>(null);
  const abrir = () => {
    if (aviso.current && !aviso.current.open) aviso.current.showModal();
  };
  useEffect(() => {
    abrir();
    // Coberta, a tecla Escape não age: ela fecharia a janela de baixo, e o texto com ela.
    const segurar = (evento: KeyboardEvent) => {
      if (evento.key !== "Escape") return;
      evento.preventDefault();
      evento.stopPropagation();
    };
    window.addEventListener("keydown", segurar, true);
    return () => window.removeEventListener("keydown", segurar, true);
  });
  return (
    <dialog
      ref={aviso}
      className="bloco casca-sem-sessao"
      onCancel={(evento) => evento.preventDefault()}
      onClose={abrir}
    >
      <p>A sessão acabou. Entre de novo para continuar.</p>
      <Botao onClick={conferir}>Tentar de novo</Botao>
      <Botao variante="contorno" onClick={sairDaPagina}>
        Sair desta página
      </Botao>
    </dialog>
  );
}

class FronteiraDoProvedor extends Component<
  { children: ReactNode; reserva: ReactNode },
  { falhou: boolean }
> {
  override state = { falhou: false };
  static getDerivedStateFromError() {
    return { falhou: true };
  }
  override render() {
    return this.state.falhou ? this.props.reserva : this.props.children;
  }
}

export interface TelasDaCasca {
  telas?: readonly TelaRegistrada[];
  secoes?: readonly SecaoDeAjustes[];
}

/** A mesma estrutura do navegador, com as telas registradas aqui. */
function Telas({ telas = TELAS, secoes = SECOES }: TelasDaCasca) {
  const produto = lerProduto();
  const { navegacao } = useCliente();
  const { dados } = useMinhaConta();
  useDiaDeHoje(dados?.fuso ?? null);
  const assinatura = produto.marca.assinatura;
  const estrutura = (
    <Estrutura
      telas={telas}
      secoes={secoes}
      Rodape={RodapeDaConta}
      nome={produto.nome}
      marca={
        assinatura ? (
          <span className="menu-marca">
            {/* O pacote leva o arquivo da marca na raiz, ao lado da página. */}
            <img
              className="menu-assinatura"
              src={assinatura.replace(/^\.?\//, "/")}
              alt={produto.nome}
              width={170}
              height={35.2381}
            />
          </span>
        ) : (
          <strong className="menu-marca">{produto.nome}</strong>
        )
      }
      navegacao={navegacao}
    />
  );
  return (
    <FronteiraDoProvedor reserva={estrutura}>
      <ProvedorDeTarefas retomar={navegacao.endereco !== "/primeiro-acesso"}>
        {estrutura}
      </ProvedorDeTarefas>
    </FronteiraDoProvedor>
  );
}

export function CascaDoMac(registro: TelasDaCasca) {
  const [falha, setFalha] = useState<FalhaDaPonte | null>(null);
  const [semSessao, setSemSessao] = useState(false);
  const [cliente, setCliente] = useState<Cliente | null>(null);
  // Lido no instante da tecla e do Voltar, que podem chegar antes da próxima pintura.
  const coberta = useRef(false);
  // Como na primeira pintura do navegador, as telas só são montadas já sabendo a conta.
  useEffect(() => {
    let montado = true;
    void abrirDadosDoMac({
      canal: canalDoApp(),
      aoSaberAHora: relogio.acertar,
      aoResponder: (nova) => {
        if (!nova || nova.codigo === "sem_sessao") {
          coberta.current = nova !== null;
          setSemSessao(coberta.current);
        }
        // Outra falha qualquer não diz que a conexão voltou.
        if (!nova || situacao(nova)) setFalha(nova);
      },
    }).then((dados) => {
      if (!montado) return;
      // Coberta, a casca segura a janela aberta: Voltar não a fecha, nem leva o texto.
      const segurarJanelas = () => coberta.current;
      setCliente({ dados, navegacao: navegacao(), relogio, ids, segurarJanelas });
    });
    return () => {
      montado = false;
    };
  }, []);
  const aviso = situacao(falha);

  return (
    <>
      <div className="casca-conteudo" data-coberta={semSessao || undefined}>
        <div className="casca-situacao" role="status">
          {aviso && <TelaEstado {...aviso} icone="aviso" />}
        </div>
        {cliente && (
          <ProvedorDoCliente {...cliente}>
            <Telas {...registro} />
          </ProvedorDoCliente>
        )}
      </div>
      {semSessao && (
        <AvisoDaSessao
          conferir={() => void cliente?.dados.consultar("minhaConta").catch(() => {})}
        />
      )}
    </>
  );
}
