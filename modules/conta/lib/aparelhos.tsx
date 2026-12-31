import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import {
  avisoSemConcluir,
  avisoSemServico,
  Bloco,
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoRodape,
  Icone,
  Lista,
} from "@app/ui";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { type AparelhoNaTela, respostaDosAparelhos } from "../contrato.ts";
import "./aparelhos.css";

const horario = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

function LinhaDoAparelho({ aparelho }: { aparelho: AparelhoNaTela }) {
  const instante = new Date(aparelho.last_contact_at);
  return (
    <li>
      <div>
        <strong dir="auto">{aparelho.name}</strong>
        {aparelho.current && (
          <span className="aparelhos-atual">
            <Icone nome="marcado" tamanho={16} /> Este Mac
          </span>
        )}
      </div>
      <small>
        Último uso{" "}
        {Number.isNaN(instante.getTime()) ? (
          "indisponível"
        ) : (
          <time dateTime={aparelho.last_contact_at}>{horario.format(instante)}</time>
        )}
        {aparelho.access_expired && " · Acesso vencido"}
      </small>
    </li>
  );
}

function falhaDaLista(erro: unknown) {
  if (erro instanceof FalhaDeDados) {
    if (erro.codigo === "sem_permissao") return "Sem permissão para ver os aparelhos.";
    if (erro.codigo === "sem_sessao") return "Entre de novo para ver os aparelhos.";
    // O adaptador do Mac pode repassar a falta de rede como ausência de resposta.
    if (erro.codigo === "sem_internet" || erro.codigo === "sem_resposta")
      return avisoSemServico("Esta seção precisa de internet.", erro);
  }
  return avisoSemServico("Não foi possível carregar os aparelhos.", erro);
}

function acompanharRede(atualizar: () => void) {
  window.addEventListener("online", atualizar);
  window.addEventListener("offline", atualizar);
  return () => {
    window.removeEventListener("online", atualizar);
    window.removeEventListener("offline", atualizar);
  };
}

export function AjustesDeAparelhos() {
  const cliente = useCliente();
  const offline = useSyncExternalStore(
    acompanharRede,
    () => !navigator.onLine,
    () => false,
  );
  const consulta = useConsulta("aparelhosDaConta", {
    ligada: !offline,
    mudaComDia: false,
    somenteServico: true,
    validar: respostaDosAparelhos.parse,
  });
  const titulo = useId();
  const dialogo = useRef<HTMLDialogElement>(null);
  const cancelar = useRef<HTMLButtonElement>(null);
  const retorno = useRef<HTMLDivElement>(null);
  const [ocupado, ocupar] = useState(false);
  const [aviso, informar] = useState("");
  const pendente = useRef<Operacao | null>(null);
  const aparelhos = consulta.dados?.devices;
  // O serviço marca o próprio aparelho. Nenhuma sessão de navegador entra na lista.
  const noMac = aparelhos?.some((item) => item.current);
  const outros = aparelhos?.some((item) => !item.current);
  const acao = noMac ? "Desconectar os outros" : "Desconectar todos";

  const disponivel = outros && !consulta.erro && !offline && !cliente.semInternet;
  useEffect(() => {
    if (!disponivel && !ocupado) dialogo.current?.close();
  }, [disponivel, ocupado]);

  async function desconectar() {
    if (ocupado || !disponivel) return;
    ocupar(true);
    informar("");
    try {
      pendente.current ??= criarOperacao(
        {
          command: "desconectarOutrosAparelhos",
          entity_id: cliente.ids.novo(),
          observed_version: null,
          changes: {},
        },
        cliente,
      );
      const recibo = await cliente.dados.enviar(pendente.current);
      pendente.current = null;
      if (recibo.result === "applied" || recibo.code === "nao_encontrado") {
        consulta.alterar(({ devices }) => ({ devices: devices.filter((item) => item.current) }));
        if (recibo.result === "applied" && noMac) informar("Outros aparelhos desconectados.");
      } else {
        informar(recibo.message ?? "Não foi possível desconectar os aparelhos.");
      }
    } catch (erro) {
      informar(avisoSemConcluir("Sem confirmação da desconexão.", erro));
    } finally {
      dialogo.current?.close();
      await consulta.revalidar();
      ocupar(false);
    }
  }

  return (
    <Bloco titulo="Aparelhos conectados" icone="protecao">
      <div className="aparelhos" tabIndex={-1} ref={retorno}>
        {offline ? (
          <p role="status">{avisoSemServico("Sem internet.")}</p>
        ) : consulta.erro || cliente.semInternet ? (
          <>
            <p role="alert">
              {cliente.semInternet
                ? avisoSemServico("Esta seção precisa de internet.")
                : falhaDaLista(consulta.erro)}
            </p>
            <Botao variante="contorno" onClick={consulta.tentarDeNovo}>
              Tentar de novo
            </Botao>
          </>
        ) : !aparelhos ? (
          <p role="status">Carregando aparelhos…</p>
        ) : aparelhos.length === 0 ? (
          <p role="status">Nenhum aparelho conectado.</p>
        ) : (
          <Lista compacta aria-label="Aparelhos conectados">
            {aparelhos.map((item) => (
              <LinhaDoAparelho key={`${item.client_id}:${item.id}`} aparelho={item} />
            ))}
          </Lista>
        )}
        {aviso && <p role="status">{aviso}</p>}
        {disponivel && (
          <Botao
            variante="perigo"
            aria-haspopup="dialog"
            carregando={ocupado}
            onClick={() => dialogo.current?.showModal()}
          >
            {acao}
          </Botao>
        )}
      </div>
      <Dialogo
        ref={dialogo}
        aria-labelledby={titulo}
        focoInicialRef={cancelar}
        focoAlternativoRef={retorno}
        onCancel={(evento) => {
          if (ocupado) evento.preventDefault();
        }}
      >
        <DialogoCabecalho>
          <h2 id={titulo}>
            {noMac ? "Desconectar os outros aparelhos?" : "Desconectar todos os aparelhos?"}
          </h2>
        </DialogoCabecalho>
        <DialogoRodape>
          <Botao
            ref={cancelar}
            variante="texto"
            disabled={ocupado}
            onClick={() => dialogo.current?.close()}
          >
            Cancelar
          </Botao>
          <Botao
            variante="perigo"
            carregando={ocupado}
            disabled={!disponivel}
            onClick={() => void desconectar()}
          >
            Desconectar
          </Botao>
        </DialogoRodape>
      </Dialogo>
    </Bloco>
  );
}
