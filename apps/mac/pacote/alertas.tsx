import { type CanalDaPonte, canalDoApp } from "@app/cliente/mac";
import { Bloco, Botao, Esqueleto, Selecao } from "@app/ui";
import { useCallback, useEffect, useState } from "react";

interface Alertas {
  permissao: "indefinida" | "concedida" | "negada";
  ligados: boolean;
  titulo: boolean;
}

type Acao = "situacao" | "pedir" | "ligar" | "desligar" | "mostrarTitulo" | "esconderTitulo";

interface Resposta {
  contract?: string;
  ok?: boolean;
  data?: Alertas;
  error?: { message?: string };
}

async function pedir(canal: CanalDaPonte, action: Acao) {
  const pedido = { contract: "ponte-mac/v1", type: "alertas", action };
  const resposta = (await canal.postMessage(pedido)) as Resposta;
  if (resposta?.contract !== "ponte-mac/v1" || !resposta.ok || !resposta.data)
    throw new Error(resposta?.error?.message ?? "O app não respondeu.");
  return resposta.data;
}

/**
 * A escolha por Mac: quem agenda é o app, com o que a central de avisos prevê. A permissão é do
 * macOS e só muda nos Ajustes do Sistema.
 */
export function AlertasDesteMac({ canal = canalDoApp() }: { canal?: CanalDaPonte }) {
  const [alertas, setAlertas] = useState<Alertas | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [porta] = useState(() => canal);

  const fazer = useCallback(
    async (acao: Acao) => {
      setEnviando(true);
      try {
        setAlertas(await pedir(porta, acao));
        setFalha(null);
      } catch (erro) {
        setFalha(erro instanceof Error ? erro.message : "O app não respondeu.");
      }
      setEnviando(false);
    },
    [porta],
  );
  useEffect(() => {
    void fazer("situacao");
    // A permissão muda nos Ajustes do Sistema, com o app atrás.
    const aoVoltar = () => void fazer("situacao");
    window.addEventListener("focus", aoVoltar);
    return () => window.removeEventListener("focus", aoVoltar);
  }, [fazer]);

  return (
    <Bloco titulo="Alertas neste Mac" icone="sino">
      {falha && (
        <>
          <p role="alert">{falha}</p>
          <Botao variante="contorno" onClick={() => void fazer("situacao")}>
            Tentar de novo
          </Botao>
        </>
      )}
      {!alertas && !falha && <Esqueleto rotulo="Carregando os alertas…" />}
      {alertas?.permissao === "negada" && (
        <p>
          O macOS não deixa este app mostrar alertas. A Central de avisos continua funcionando. Para
          mudar, abra Ajustes do Sistema, depois Notificações, e permita os deste app.
        </p>
      )}
      {alertas?.permissao === "indefinida" && (
        <>
          <p>
            Este Mac pode avisar na hora, mesmo sem internet. O macOS vai pedir a sua permissão.
          </p>
          <Botao disabled={enviando} onClick={() => void fazer("pedir")}>
            Permitir alertas
          </Botao>
        </>
      )}
      {alertas?.permissao === "concedida" && (
        <>
          <Selecao
            rotulo="Avisar neste Mac"
            checked={alertas.ligados}
            disabled={enviando}
            onChange={(evento) => void fazer(evento.currentTarget.checked ? "ligar" : "desligar")}
          />
          <Selecao
            rotulo="Mostrar o título no alerta"
            checked={alertas.titulo}
            disabled={enviando || !alertas.ligados}
            onChange={(evento) =>
              void fazer(evento.currentTarget.checked ? "mostrarTitulo" : "esconderTitulo")
            }
          />
          <p>
            Sem o título, o alerta diz só “Você tem um aviso”. Conta a pagar nunca mostra nome nem
            valor.
          </p>
        </>
      )}
    </Bloco>
  );
}
