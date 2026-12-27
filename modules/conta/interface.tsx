"use client";

import { fuso } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { Bloco, Botao, Esqueleto, Icone, TelaEstado } from "@app/ui";
import { type MouseEventHandler, type ReactNode, useEffect, useRef, useState } from "react";
import { respostaMinhaConta } from "./contrato.ts";
import type { Aparencia } from "./dominio.ts";
import { LinhaDoFuso, type PreviaDoFuso, SugestaoDeFuso } from "./lib/fuso.tsx";
import { SecaoDeAparencia } from "./lib/secao-de-aparencia.tsx";
import "./lib/conta.css";

function validarMinhaConta(valor: unknown) {
  const resultado = respostaMinhaConta.safeParse(valor);
  if (!resultado.success)
    throw new FalhaDeDados("formato_invalido", "Não foi possível ler a conta.");
  return resultado.data;
}

export function useMinhaConta() {
  const consulta = useConsulta("minhaConta", {
    validade: 60_000,
    mudaComDia: false,
    validar: validarMinhaConta,
  });
  const conta = consulta.dados;
  const revalidar = consulta.revalidar;
  useEffect(() => {
    const aoFocar = () => void revalidar();
    window.addEventListener("focus", aoFocar);
    return () => window.removeEventListener("focus", aoFocar);
  }, [revalidar]);
  useEffect(() => {
    if (!conta) return;
    aplicarAparencia(document.documentElement, {
      tema: conta.aparencia.theme,
      transparencia: conta.aparencia.transparency,
      reduzirMovimento: conta.aparencia.reduce_motion,
    });
  }, [conta]);
  let regiao = null;
  try {
    if (conta) regiao = fuso(conta.fuso);
  } catch {
    /* O navegador não reconhece a região. */
  }
  return { ...consulta, dados: conta ? { ...conta, fuso: regiao } : undefined };
}

export function RodapeDaConta({
  endereco,
  ativo,
  aoAbrir,
}: {
  endereco: string;
  ativo: boolean;
  aoAbrir: MouseEventHandler<HTMLAnchorElement>;
}) {
  const { dados } = useMinhaConta();
  const nomes = dados?.nome.trim().split(/\s+/).filter(Boolean) ?? [];
  const iniciais =
    `${nomes[0]?.[0] ?? ""}${nomes.length > 1 ? (nomes.at(-1)?.[0] ?? "") : ""}`.toUpperCase();
  return (
    <a
      className="conta-rodape"
      href={endereco}
      aria-current={ativo ? "page" : undefined}
      aria-label={dados ? `${dados.nome} — Minha conta` : "Minha conta"}
      onClick={aoAbrir}
    >
      <span className="conta-avatar" aria-hidden="true">
        {dados ? iniciais : <Icone nome="perfil" tamanho={20} />}
      </span>
      <span className="conta-rodape-texto">
        <span>{dados?.nome ?? "Minha conta"}</span>
        {dados && <span className="conta-rodape-subtitulo">Minha conta</span>}
      </span>
      <Icone nome="ajustes" tamanho={18} className="conta-ajustes" />
    </a>
  );
}

export function MeuPerfil({ children, Previa }: PreviaDoFuso & { children?: ReactNode }) {
  const { dados, erro, tentarDeNovo } = useMinhaConta();
  if ((!dados && erro) || (dados && !dados.fuso))
    return (
      <TelaEstado
        titulo="Meu perfil"
        descricao="Não foi possível carregar seu perfil."
        icone="erro"
      >
        <Botao variante="contorno" onClick={tentarDeNovo}>
          Tentar novamente
        </Botao>
        {children}
      </TelaEstado>
    );
  return (
    <Bloco titulo="Meu perfil" icone="perfil" className="conta-perfil">
      {dados ? (
        <dl>
          <dt>Nome</dt>
          <dd>{dados.nome}</dd>
          <dt>E-mail</dt>
          <dd>{dados.email}</dd>
          <dt>Fuso horário</dt>
          <dd>{dados.fuso && <LinhaDoFuso daConta={dados.fuso} Previa={Previa} />}</dd>
        </dl>
      ) : (
        <Esqueleto rotulo="Carregando perfil…" />
      )}
      {dados && <SugestaoDeFuso Previa={Previa} />}
      {children}
    </Bloco>
  );
}

/** Aplica a escolha recebida da conta; a ausência de tema explícito segue o sistema. */
export function aplicarAparencia(raiz: HTMLElement, escolha: import("./dominio.ts").Aparencia) {
  if (escolha.tema === "sistema") raiz.removeAttribute("data-mc-theme");
  else raiz.setAttribute("data-mc-theme", escolha.tema);
  raiz.toggleAttribute("data-mc-sem-transparencia", !escolha.transparencia);
  raiz.toggleAttribute("data-mc-reduzir-movimento", escolha.reduzirMovimento);
}

export { BaixarMeusDados, type EstadoDoPacote, type PortaDoPacote } from "./lib/baixar-dados.tsx";
export { SecaoDeAparencia };

function usePreferenciaDoSistema(consulta: string) {
  const [ativa, definir] = useState(false);
  useEffect(() => {
    const media = window.matchMedia(consulta);
    const atualizar = () => definir(media.matches);
    atualizar();
    media.addEventListener("change", atualizar);
    return () => media.removeEventListener("change", atualizar);
  }, [consulta]);
  return ativa;
}

/** A tela só guarda uma escolha depois de o serviço confirmar seu recibo. */
export function AjustesDeAparencia() {
  const cliente = useCliente();
  const consulta = useMinhaConta();
  const [provisoria, definirProvisoria] = useState<Aparencia | null>(null);
  const [ocupada, definirOcupada] = useState(false);
  const [erro, definirErro] = useState("");
  const emCurso = useRef(false);
  const pendente = useRef<{ chave: string; operacao: Operacao } | null>(null);
  const escuro = usePreferenciaDoSistema("(prefers-color-scheme: dark)");
  const reduzMovimento = usePreferenciaDoSistema("(prefers-reduced-motion: reduce)");
  const reduzTransparencia = usePreferenciaDoSistema("(prefers-reduced-transparency: reduce)");
  const aumentaContraste = usePreferenciaDoSistema("(prefers-contrast: more)");
  const lida = consulta.dados?.aparencia;

  async function mudar(escolha: Aparencia) {
    if (!lida || emCurso.current) return;
    const anterior: Aparencia = {
      tema: lida.theme,
      transparencia: lida.transparency,
      reduzirMovimento: lida.reduce_motion,
    };
    const campos = {
      theme: { seen: lida.theme, next: escolha.tema },
      transparency: { seen: lida.transparency, next: escolha.transparencia },
      reduce_motion: { seen: lida.reduce_motion, next: escolha.reduzirMovimento },
    };
    const changes = Object.fromEntries(
      Object.entries(campos).filter(([, valor]) => valor.seen !== valor.next),
    );
    if (!Object.keys(changes).length) return;
    const chave = JSON.stringify([lida.version, changes]);
    if (pendente.current?.chave !== chave) {
      pendente.current = {
        chave,
        operacao: criarOperacao(
          {
            command: "mudarAparencia",
            entity_id: cliente.dados.conta,
            observed_version: lida.version,
            changes,
          },
          cliente,
        ),
      };
    }
    emCurso.current = true;
    definirOcupada(true);
    definirErro("");
    definirProvisoria(escolha);
    aplicarAparencia(document.documentElement, escolha);
    try {
      const recibo = await cliente.dados.enviar(pendente.current.operacao);
      pendente.current = null;
      if (recibo.result !== "applied") {
        aplicarAparencia(document.documentElement, anterior);
        definirErro(recibo.message ?? "A aparência mudou em outro lugar. Confira e tente de novo.");
      } else {
        consulta.alterar((atual) => ({
          ...atual,
          aparencia: {
            theme: escolha.tema,
            transparency: escolha.transparencia,
            reduce_motion: escolha.reduzirMovimento,
            version: recibo.version ?? lida.version + 1,
          },
        }));
      }
      await consulta.revalidar();
    } catch (falha) {
      aplicarAparencia(document.documentElement, anterior);
      definirErro(
        falha instanceof FalhaDeDados && falha.codigo === "sem_permissao"
          ? "Você não tem permissão para alterar a aparência."
          : "Sem resposta. Confira a conexão e tente de novo.",
      );
    } finally {
      definirProvisoria(null);
      definirOcupada(false);
      emCurso.current = false;
    }
  }

  if (!lida)
    return (
      <Bloco titulo="Aparência" icone="aparencia">
        {consulta.erro ? (
          <>
            <p role="alert">Não foi possível carregar a aparência. Confira a conexão.</p>
            <Botao variante="contorno" onClick={consulta.tentarDeNovo}>
              Tentar novamente
            </Botao>
          </>
        ) : (
          <Esqueleto rotulo="Carregando aparência…" />
        )}
      </Bloco>
    );
  return (
    <SecaoDeAparencia
      escolha={
        provisoria ?? {
          tema: lida.theme,
          transparencia: lida.transparency,
          reduzirMovimento: lida.reduce_motion,
        }
      }
      sistemaEscuro={escuro}
      sistemaReduzMovimento={reduzMovimento}
      sistemaReduzTransparencia={reduzTransparencia || aumentaContraste}
      ocupada={ocupada}
      erro={erro}
      aoMudar={(valor) => void mudar(valor)}
    />
  );
}
export { type PreviaDoFuso, SugestaoDeFuso } from "./lib/fuso.tsx";

/** O menu nativo pede a mesma gravação dos Ajustes, mesmo em outra tela. */
export function GerenteDaTransparenciaDoMac() {
  const cliente = useCliente();
  const conta = useMinhaConta();
  const lida = conta.dados?.aparencia;
  const revalidar = conta.revalidar;
  const alterar = conta.alterar;
  const [erro, definirErro] = useState("");
  const ocupada = useRef(false);
  const pendente = useRef<{ chave: string; operacao: Operacao } | null>(null);
  useEffect(() => {
    const receber = (evento: Event) => {
      const ligada = (evento as CustomEvent<unknown>).detail;
      if (typeof ligada !== "boolean" || !lida || ocupada.current || ligada === lida.transparency)
        return;
      const anterior: Aparencia = {
        tema: lida.theme,
        transparencia: lida.transparency,
        reduzirMovimento: lida.reduce_motion,
      };
      const nova = { ...anterior, transparencia: ligada };
      const chave = JSON.stringify([lida.version, lida.transparency, ligada]);
      if (pendente.current?.chave !== chave) {
        pendente.current = {
          chave,
          operacao: criarOperacao(
            {
              command: "mudarAparencia",
              entity_id: cliente.dados.conta,
              observed_version: lida.version,
              changes: { transparency: { seen: lida.transparency, next: ligada } },
            },
            cliente,
          ),
        };
      }
      const operacao = pendente.current.operacao;
      ocupada.current = true;
      definirErro("");
      aplicarAparencia(document.documentElement, nova);
      void cliente.dados
        .enviar(operacao)
        .then(async (recibo) => {
          pendente.current = null;
          if (recibo.result !== "applied") {
            aplicarAparencia(document.documentElement, anterior);
            definirErro(
              recibo.message ?? "A aparência mudou em outro lugar. Confira e tente de novo.",
            );
          } else {
            alterar((atual) => ({
              ...atual,
              aparencia: {
                ...atual.aparencia,
                transparency: ligada,
                version: recibo.version ?? lida.version + 1,
              },
            }));
          }
          await revalidar();
        })
        .catch(() => {
          aplicarAparencia(document.documentElement, anterior);
          definirErro("Sem resposta. Confira a conexão e tente de novo.");
        })
        .finally(() => {
          ocupada.current = false;
        });
    };
    window.addEventListener("app:transparencia-da-janela", receber);
    return () => window.removeEventListener("app:transparencia-da-janela", receber);
  }, [cliente, lida, revalidar, alterar]);
  return erro ? <p role="alert">{erro}</p> : null;
}
