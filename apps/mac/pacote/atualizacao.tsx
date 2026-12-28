import type { CanalDaPonte } from "@app/cliente/mac";
import { Botao } from "@app/ui";
import { useCallback, useEffect, useState } from "react";

interface Versao {
  versao: string | null;
  adiada: boolean;
}

interface Resposta {
  contract?: string;
  ok?: boolean;
  data?: Versao;
  error?: { message?: string };
}

async function pedir(canal: CanalDaPonte, action: "situacao" | "atualizar" | "adiar") {
  const pedido = { contract: "ponte-mac/v1", type: "atualizacao", action };
  const resposta = (await canal.postMessage(pedido)) as Resposta;
  if (resposta?.contract !== "ponte-mac/v1" || !resposta.ok || !resposta.data)
    throw new Error(resposta?.error?.message ?? "O app não respondeu.");
  return resposta.data;
}

/**
 * O aviso de versão nova. Quem procura, confere e abre o pacote é o app. Com o app antigo demais
 * para o serviço, a atualização é o caminho e não há "Depois".
 */
export function AvisoDeAtualizacao({
  canal,
  exigida = false,
}: {
  canal: CanalDaPonte;
  exigida?: boolean;
}) {
  const [versao, setVersao] = useState<Versao | null>(null);
  const [abrindo, setAbrindo] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);

  const conferir = useCallback(async () => {
    try {
      setVersao(await pedir(canal, "situacao"));
    } catch {
      // Sem resposta não há o que anunciar; o menu continua procurando.
    }
  }, [canal]);
  useEffect(() => {
    void conferir();
    const aoAchar = () => void conferir();
    window.addEventListener("casca:atualizacao", aoAchar);
    return () => window.removeEventListener("casca:atualizacao", aoAchar);
  }, [conferir]);

  if (!versao?.versao || (versao.adiada && !exigida)) return null;

  const atualizar = async () => {
    setAbrindo(true);
    setFalha(null);
    try {
      await pedir(canal, "atualizar");
    } catch (erro) {
      setFalha(erro instanceof Error ? erro.message : "O app não respondeu.");
    }
    setAbrindo(false);
  };
  const adiar = async () => {
    try {
      setVersao(await pedir(canal, "adiar"));
    } catch {
      setVersao(null);
    }
  };

  return (
    <section className="casca-atualizacao" aria-label="Atualização do app">
      <p role="status">
        A versão {versao.versao} está disponível. O app fecha e o pacote abre para você arrastar.
      </p>
      {falha && <p role="alert">{falha}</p>}
      <div className="casca-atualizacao-acoes">
        <Botao carregando={abrindo} onClick={() => void atualizar()}>
          Atualizar
        </Botao>
        {!exigida && (
          <Botao variante="contorno" disabled={abrindo} onClick={() => void adiar()}>
            Depois
          </Botao>
        )}
      </div>
    </section>
  );
}
