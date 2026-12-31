import { type ConsultaDoDrive, idDoDrive } from "@app/arquivos/contrato";
import {
  type LugarDoDrive,
  type PortaNativaDeArquivos,
  ProvedorDeEnviosNoMac,
  TelaDoDrive,
} from "@app/arquivos/interface";
import { useCliente, useConsulta, useJanelaAberta } from "@app/cliente/interface";
import { acessoDoMac, canalDoApp, driveDoMac } from "@app/cliente/mac";
import { DriveGoogle } from "@app/conexoes/interface";
import { useMinhaConta } from "@app/conta/interface";
import { type BlocoDoPainel, useAreas } from "@app/painel/interface";
import { JanelaDoRegistro, ProjetosDoRegistro } from "@app/projetos/interface";
import { TelaDeTranscricao } from "@app/reunioes/interface";
import { Bloco } from "@app/ui";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";

const MUDANCA = "drive:navegacao";
const arquivos: PortaNativaDeArquivos = { modo: "mac", ...driveDoMac(canalDoApp()) };

export function EnviosDoMac({ children }: { children: ReactNode }) {
  return <ProvedorDeEnviosNoMac arquivos={arquivos}>{children}</ProvedorDeEnviosNoMac>;
}

function observar(aoMudar: () => void) {
  window.addEventListener("popstate", aoMudar);
  window.addEventListener(MUDANCA, aoMudar);
  return () => {
    window.removeEventListener("popstate", aoMudar);
    window.removeEventListener(MUDANCA, aoMudar);
  };
}

function lugar(): LugarDoDrive {
  const busca = new URLSearchParams(window.location.search);
  if (busca.has("lixeira")) return "lixeira";
  return idDoDrive.safeParse(busca.get("pasta")).data ?? null;
}

function endereco(destino: LugarDoDrive) {
  if (destino === null) return "/drive";
  if (destino === "lixeira") return "/drive?lixeira";
  return `/drive?${new URLSearchParams({ pasta: destino })}`;
}

function irPara(destino: LugarDoDrive) {
  if (destino === lugar()) return;
  history.pushState(null, "", endereco(destino));
  window.dispatchEvent(new Event(MUDANCA));
}

function observarConexao(aoMudar: () => void) {
  window.addEventListener("offline", aoMudar);
  window.addEventListener("online", aoMudar);
  return () => {
    window.removeEventListener("offline", aoMudar);
    window.removeEventListener("online", aoMudar);
  };
}

export function DriveMac() {
  const { dados } = useMinhaConta();
  const { dados: porta } = useCliente();
  const [transcricao, abrirTranscricao] = useState<string | null>(null);
  const [falaInicial, definirFalaInicial] = useState<string | null>(null);
  useEffect(() => {
    function lerDestino() {
      const url = new URL(window.location.href);
      const pedida = idDoDrive.safeParse(url.searchParams.get("transcricao")).data;
      if (!pedida) return;
      definirFalaInicial(idDoDrive.safeParse(url.searchParams.get("fala")).data ?? null);
      url.searchParams.delete("transcricao");
      url.searchParams.delete("fala");
      history.replaceState(history.state, "", url);
      abrirTranscricao(pedida);
    }
    lerDestino();
    window.addEventListener("popstate", lerDestino);
    return () => window.removeEventListener("popstate", lerDestino);
  }, []);
  const janela = useJanelaAberta<{
    tipo: string;
    id: string;
    nome: string;
    acionador: HTMLElement;
  }>();
  const projetos = !useAreas().desativadas.has("projetos");
  const atual = useSyncExternalStore(observar, lugar, () => null);
  const offline = useSyncExternalStore(
    observarConexao,
    () => !navigator.onLine,
    () => false,
  );
  if (transcricao && !offline)
    return (
      <TelaDeTranscricao
        key={`${porta.conta}:${transcricao}`}
        id={transcricao}
        falaInicial={falaInicial}
        fuso={dados?.fuso ?? "UTC"}
        voltar={() => {
          definirFalaInicial(null);
          abrirTranscricao(null);
        }}
        noTopo={projetos ? <ProjetosDoRegistro tipo="reuniao" id={transcricao} /> : undefined}
      />
    );
  return (
    <>
      <TelaDoDrive
        abrirTranscricao={abrirTranscricao}
        arquivos={arquivos}
        fuso={dados?.fuso ?? "UTC"}
        googleDrive={
          !offline && (
            <DriveGoogle
              verPasta={irPara}
              noMac
              abrirNoNavegador={() => acessoDoMac(canalDoApp()).abrirDriveGoogle()}
              vincular={
                projetos
                  ? (id, nome, acionador) =>
                      janela.abrir({ tipo: "arquivo_google", id, nome, acionador })
                  : undefined
              }
            />
          )
        }
        navegacao={{ lugar: atual, endereco, irPara }}
        offline={offline}
        acaoNoArquivo={
          projetos
            ? {
                rotulo: "Projetos",
                abrir: (item, acionador) =>
                  janela.abrir({
                    tipo: item.origin === "timbro" ? "reuniao" : "arquivo",
                    id: item.id,
                    nome: item.name,
                    acionador,
                  }),
              }
            : undefined
        }
      />
      {janela.montar((registro, fechar) => (
        <JanelaDoRegistro {...registro} aoFechar={fechar} />
      ))}
    </>
  );
}

function useUsoDoDrive() {
  return useConsulta<ConsultaDoDrive>("drive", { mudaComDia: false });
}

function useAcompanhamento() {
  const { dados, demorado, atualizadoEm, tentarDeNovo } = useUsoDoDrive();
  const { dados: conta } = useMinhaConta();
  return {
    disponivel: Boolean(dados),
    fuso: conta?.fuso ?? null,
    demorado,
    atualizadoEm,
    tentarDeNovo,
  };
}

function UsoDoDrive() {
  const { dados, erro } = useUsoDoDrive();
  const inteiro = new Intl.NumberFormat("pt-BR");
  return (
    <Bloco titulo="Drive" icone="drive">
      {dados ? (
        <p>
          {inteiro.format(dados.total_bytes)} bytes usados, {inteiro.format(dados.trash_bytes)}{" "}
          bytes na lixeira
        </p>
      ) : (
        <p>{erro ? "O uso do Drive está indisponível." : "Carregando o uso do Drive…"}</p>
      )}
      <p>
        <a href="/drive">Abrir Drive</a>
      </p>
    </Bloco>
  );
}

export const blocoDoDriveNoMac: BlocoDoPainel = {
  id: "drive",
  modulo: "arquivos",
  titulo: "Drive",
  Bloco: UsoDoDrive,
  lugar: { coluna: "estreita", ordem: 4 },
  acompanhamento: { consulta: "drive", useLeitura: useAcompanhamento },
};
