"use client";

import { fuso } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import {
  useCliente,
  useConsulta,
  useJanelaAberta,
  useJanelaComRascunho,
} from "@app/cliente/interface";
import {
  avisoSemConcluir,
  avisoSemServico,
  Bloco,
  Botao,
  Campo,
  CampoSenha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  Icone,
  PerguntaDeDescarte,
  servicoDesteMac,
  TelaEstado,
} from "@app/ui";
import { RecorteDaFoto } from "@app/ui/recorte-de-imagem";
import {
  createContext,
  type FormEvent,
  type MouseEventHandler,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import {
  type PerfilDaConta,
  respostaDaPreferenciaDoMenu,
  respostaDoPerfil,
  respostaMinhaConta,
} from "./contrato.ts";
import {
  type Aparencia,
  enderecoDoAtalho,
  FUSO_DE_RESERVA,
  iniciaisDoNome,
  regiaoConhecida,
} from "./dominio.ts";
import { AjusteDaCapa, useImagemDaCapa } from "./lib/capa-interface.tsx";
import { SemEnvioDeEmail } from "./lib/entrada/sem-envio.ts";
import { LinhaDoFuso, type PreviaDoFuso, SugestaoDeFuso } from "./lib/fuso.tsx";
import { type PortaDeRecorteNativo, RecorteNativo } from "./lib/recorte-nativo.tsx";
import { SecaoDeAparencia } from "./lib/secao-de-aparencia.tsx";
import "./lib/conta.css";

export { AjustesDeAgentes } from "./lib/agentes.tsx";
export { CascaDaEntrada } from "./lib/entrada/casca.tsx";
export { CriarConta, type DadosDoCadastro } from "./lib/entrada/criar-conta.tsx";
export {
  type DadosDaEntrada,
  Entrada,
  FormularioDaEntrada,
} from "./lib/entrada/entrar.tsx";
export {
  MolduraDaEntrada,
  type PainelDaEntrada,
  type PassoDaEntrada,
  type TopoDaEntrada,
} from "./lib/entrada/moldura.tsx";
export {
  type DestinoDaEntrada,
  type LadoDaEntrada,
  PAINEL_DA_ENTRADA,
} from "./lib/entrada/partes.tsx";
export {
  AVISO_DO_COFRE,
  type PedidoDoLink,
  RecuperarSenha,
} from "./lib/entrada/recuperar-senha.tsx";
export { RecusaDaEntrada } from "./lib/entrada/recusa.ts";
export { RodapeLegal } from "./lib/entrada/rodape-legal.tsx";
export {
  type MudancaDaConfiguracao,
  MudouNoutroAparelho,
  useOnboarding,
} from "./lib/onboarding-tela.ts";

export interface PortaDeFotoDoPerfil {
  enviar(arquivo: File): Promise<string>;
  recorteNativo?: never;
  ler(id: string, sinal: AbortSignal): Promise<string>;
}
interface PortaDeFotoNativa {
  enviar?: never;
  recorteNativo: PortaDeRecorteNativo;
  ler(id: string, sinal: AbortSignal): Promise<string>;
}
type PortaDeFoto = PortaDeFotoDoPerfil | PortaDeFotoNativa;

const ContextoDaFoto = createContext<PortaDeFoto | null>(null);
export function ProvedorDeFotoDoPerfil({
  porta,
  children,
}: {
  porta: PortaDeFoto;
  children: ReactNode;
}) {
  return <ContextoDaFoto.Provider value={porta}>{children}</ContextoDaFoto.Provider>;
}
export function usePortaDeFotoDoPerfil() {
  return useContext(ContextoDaFoto);
}

function validarPerfil(valor: unknown) {
  const resultado = respostaDoPerfil.safeParse(valor);
  if (!resultado.success)
    throw new FalhaDeDados("formato_invalido", "Não foi possível ler seu perfil.");
  return resultado.data;
}

export function usePerfilDaConta() {
  return useConsulta("perfilDaConta", {
    validade: 60_000,
    mudaComDia: false,
    validar: validarPerfil,
  });
}

function AvatarDoPerfil({ perfil, classe = "" }: { perfil: PerfilDaConta; classe?: string }) {
  const porta = usePortaDeFotoDoPerfil();
  const [imagem, definirImagem] = useState<{ id: string; dados: string } | null>(null);
  useEffect(() => {
    if (!porta || !perfil.photo_id) return;
    const controle = new AbortController();
    const id = perfil.photo_id;
    void porta
      .ler(id, controle.signal)
      .then((dados) => {
        if (!controle.signal.aborted) definirImagem({ id, dados });
      })
      .catch(() => {
        if (!controle.signal.aborted) definirImagem(null);
      });
    return () => controle.abort();
  }, [porta, perfil.photo_id]);
  const dados = imagem?.id === perfil.photo_id ? imagem.dados : null;
  return (
    <span className={`conta-avatar ${classe}`} aria-hidden="true">
      {dados ? <img src={dados} alt="" /> : iniciaisDoNome(perfil.name)}
    </span>
  );
}

function validarMinhaConta(valor: unknown) {
  const resultado = respostaMinhaConta.safeParse(valor);
  if (!resultado.success)
    throw new FalhaDeDados("formato_invalido", "Não foi possível ler a conta.");
  return resultado.data;
}

/** A conta vem pronta na primeira pintura web; o perfil, só depois que o cliente pede. */
function useContaDaPintura() {
  return useConsulta("minhaConta", {
    validade: 60_000,
    mudaComDia: false,
    validar: validarMinhaConta,
  });
}

function validarPreferenciaDoMenu(valor: unknown) {
  const resultado = respostaDaPreferenciaDoMenu.safeParse(valor);
  if (!resultado.success)
    throw new FalhaDeDados("formato_invalido", "Não foi possível ler o menu.");
  return resultado.data;
}

/** A escolha do menu (ADR 0142). Chega pronta na primeira pintura, na web e no Mac. */
export function usePreferenciaDoMenu() {
  return useConsulta("preferenciaDoMenu", {
    validade: 60_000,
    mudaComDia: false,
    validar: validarPreferenciaDoMenu,
  });
}

export function useMinhaConta() {
  const consulta = useContaDaPintura();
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
  const { dados } = usePerfilDaConta();
  return (
    <a
      className="conta-rodape"
      href={endereco}
      aria-current={ativo ? "page" : undefined}
      aria-label={dados ? `${dados.name} — Minha conta` : "Minha conta"}
      onClick={aoAbrir}
    >
      {dados ? (
        <AvatarDoPerfil perfil={dados} />
      ) : (
        <span className="conta-avatar" aria-hidden="true">
          <Icone nome="perfil" tamanho={20} />
        </span>
      )}
      <span className="conta-rodape-texto">
        <span>{dados?.name ?? "Minha conta"}</span>
        {dados && <span className="conta-rodape-subtitulo">Minha conta</span>}
      </span>
      <Icone nome="ajustes" tamanho={18} className="conta-ajustes" />
    </a>
  );
}

export { SemEnvioDeEmail };

/**
 * Onde as mensagens ficam quando o e-mail não sai desta máquina. Nulo: ele sai de verdade.
 */
export const CaixaDeEmailDaMaquina = createContext<string | null>(null);

/** No app do Mac o e-mail se confirma no navegador, e quem o abre é o app. */
export const ConfirmacaoNoNavegador = createContext<(() => Promise<unknown>) | null>(null);

export function AvisoDeEmailPendente({
  somenteNavegador = false,
}: {
  somenteNavegador?: boolean;
} = {}) {
  const { dados, tentarDeNovo } = useMinhaConta();
  const { dados: porta } = useCliente();
  const caixa = useContext(CaixaDeEmailDaMaquina);
  const abrirNoNavegador = useContext(ConfirmacaoNoNavegador);
  const semEnvio = useContext(SemEnvioDeEmail);
  const id = useId();
  const [dispensado, dispensar] = useState(false);
  const [ocupado, ocupar] = useState(false);
  const [mensagem, setMensagem] = useState("");
  const [erro, setErro] = useState("");
  if (!dados || (dados.emailConfirmado && !dados.trocaEmailPendente) || dispensado) return null;

  if (semEnvio)
    return (
      <section className="conta-email-pendente" aria-label="E-mail não confirmado">
        <p>
          <strong>Ainda não enviamos e-mail.</strong> Se você esquecer a senha, não há como receber
          um link para trocá-la: guarde-a bem.
        </p>
        <Botao variante="texto" onClick={() => dispensar(true)}>
          Dispensar aviso
        </Botao>
      </section>
    );

  async function enviar(caminho: string, corpo: object) {
    if (ocupado) return;
    ocupar(true);
    setMensagem("");
    setErro("");
    try {
      const resposta = await fetch(caminho, {
        method: "POST",
        headers: { "content-type": "application/json", "x-app-account": porta.conta },
        body: JSON.stringify(corpo),
        signal: AbortSignal.timeout(15_000),
      });
      if (!resposta.ok) {
        const resultado = (await resposta.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setErro(resultado?.error?.message ?? "Não foi possível concluir. Tente de novo.");
      } else if (caminho === "/api/confirmar-email") {
        setMensagem("E-mail confirmado.");
        tentarDeNovo();
      } else setMensagem("Se houver um envio disponível, o código chegará em alguns minutos.");
    } catch {
      setErro(avisoSemServico("Sem resposta. Confira a conexão e tente de novo."));
    } finally {
      ocupar(false);
    }
  }

  function confirmar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const codigo = String(new FormData(evento.currentTarget).get("codigo") ?? "");
    void enviar("/api/confirmar-email", { codigo });
  }
  return (
    <section className="conta-email-pendente" aria-label="E-mail não confirmado">
      <p>
        {dados.trocaEmailPendente ? (
          <strong>Confirme seu novo endereço de e-mail.</strong>
        ) : dados.email === null ? (
          <strong>Este endereço passou para outra pessoa. Informe outro e-mail.</strong>
        ) : (
          <>
            <strong>Confirme seu e-mail.</strong> Se você esquecer a senha antes de confirmar, pode
            perder o acesso à conta.
          </>
        )}
      </p>
      {caixa && (
        <p>
          Neste ambiente o e-mail não sai do computador: o código está na{" "}
          <a href={caixa} target="_blank" rel="noreferrer">
            caixa de e-mail desta máquina
          </a>
          .
        </p>
      )}
      {somenteNavegador ? (
        <>
          <p>A confirmação é feita no navegador, em Meu perfil. Ao voltar, este aviso sai.</p>
          {servicoDesteMac() && (
            <p>
              Neste ambiente o e-mail não sai do computador: o código está na caixa de e-mail desta
              máquina, com o link no mesmo aviso, no navegador.
            </p>
          )}
          {abrirNoNavegador && (
            <Botao
              variante="contorno"
              onClick={() => {
                setErro("");
                void abrirNoNavegador().catch(() =>
                  setErro("Não foi possível abrir o navegador. Tente de novo."),
                );
              }}
            >
              Confirmar no navegador
            </Botao>
          )}
        </>
      ) : (
        (dados.email !== null || dados.trocaEmailPendente) && (
          <>
            <form onSubmit={confirmar}>
              <Campo
                id={id}
                name="codigo"
                rotulo="Código de confirmação"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
              />
              <Botao type="submit" variante="contorno" carregando={ocupado}>
                Confirmar e-mail
              </Botao>
            </form>
            <Botao
              variante="texto"
              disabled={ocupado}
              onClick={() => void enviar("/api/reenviar-confirmacao", {})}
            >
              Reenviar código
            </Botao>
          </>
        )
      )}
      {mensagem && <p role="status">{mensagem}</p>}
      {erro && <p role="alert">{erro}</p>}
      <Botao variante="texto" onClick={() => dispensar(true)}>
        Dispensar aviso
      </Botao>
    </section>
  );
}

type MudancaDoPerfil = Record<string, { seen: unknown; next: unknown }>;

function useEdicaoDoPerfil() {
  const cliente = useCliente();
  const consulta = usePerfilDaConta();
  const conta = useMinhaConta();
  const pendentes = useRef(new Map<string, Operacao>());
  return async (perfil: PerfilDaConta, changes: MudancaDoPerfil) => {
    const chave = JSON.stringify({ id: perfil.id, version: perfil.version, changes });
    const operacao =
      pendentes.current.get(chave) ??
      criarOperacao(
        {
          command: "editarPerfil",
          entity_id: perfil.id,
          observed_version: perfil.version,
          changes,
        },
        cliente,
      );
    pendentes.current.set(chave, operacao);
    const recibo = await cliente.dados.enviar(operacao);
    pendentes.current.delete(chave);
    if (recibo.result !== "applied") {
      void consulta.revalidar();
      throw new Error(
        recibo.result === "conflict"
          ? "Seu perfil mudou. Confira e tente novamente."
          : (recibo.message ?? "Não foi possível salvar seu perfil."),
      );
    }
    await Promise.all([consulta.revalidar(), conta.revalidar()]);
  };
}

/** A regra do comando para os dois nomes: até 100 caracteres, sem controle. */
const cabeComoNome = (texto: string) =>
  [...texto].length <= 100 && texto.isWellFormed() && !/[\p{Cc}]/u.test(texto);

/**
 * Sem armazenamento o envio é recusado. Só o serviço sabe disso: a cópia do Mac não responde por
 * ele, e sem resposta, sem o sinal ou com a releitura em falha não há botão.
 */
function useHaArmazenamento() {
  const capa = useConsulta<{ photo_available?: unknown } | null>("capaDoPainel", {
    somenteServico: true,
    mudaComDia: false,
  });
  return !capa.erro && capa.dados?.photo_available === true;
}

function DialogoDoPerfil({
  perfil,
  fechar,
  acionador,
  salvar,
}: {
  perfil: PerfilDaConta;
  fechar(): void;
  acionador: HTMLElement;
  salvar(perfil: PerfilDaConta, changes: MudancaDoPerfil): Promise<void>;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const consulta = usePerfilDaConta();
  const porta = usePortaDeFotoDoPerfil();
  const haArmazenamento = useHaArmazenamento();
  const [nome, definirNome] = useState(perfil.name);
  const nomeAtual = useRef(perfil.name);
  const [saudacao, definirSaudacao] = useState(perfil.preferred_name ?? "");
  const saudacaoAtual = useRef(saudacao);
  const ocupadoAtual = useRef(false);
  const ocupar = (valor: boolean) => {
    ocupadoAtual.current = valor;
    definirOcupado(valor);
  };
  const protecao = useJanelaComRascunho({
    dialogoRef: dialogo,
    mudou: () =>
      nomeAtual.current !== perfil.name || saudacaoAtual.current !== (perfil.preferred_name ?? ""),
    ocupado: () => ocupadoAtual.current,
    aoFechar: fechar,
  });
  const [recortar, definirRecortar] = useState(false);
  const [ocupado, definirOcupado] = useState(false);
  const [erro, definirErro] = useState<string | null>(null);
  const [removendo, definirRemovendo] = useState(false);
  const voltarRef = useRef<HTMLButtonElement>(null);
  const removerRef = useRef<HTMLButtonElement>(null);
  const alterarRef = useRef<HTMLButtonElement>(null);
  const perguntaJaAberta = useRef(false);
  useEffect(() => {
    dialogo.current?.showModal();
  }, []);
  // O foco vai para "Voltar", que não apaga nada, e volta para onde a pessoa estava.
  useEffect(() => {
    if (removendo) voltarRef.current?.focus();
    else if (perguntaJaAberta.current)
      (
        removerRef.current ??
        alterarRef.current ??
        dialogo.current?.querySelector<HTMLElement>("#conta-nome-exibicao")
      )?.focus();
    perguntaJaAberta.current = removendo;
  }, [removendo]);
  const atual = consulta.dados ?? perfil;

  async function nomear(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const limpo = nome.trim();
    if (!limpo || !cabeComoNome(limpo)) {
      definirErro("Informe um nome de até 100 caracteres.");
      return;
    }
    // Vazio é o mesmo que não ter: a saudação volta a usar o nome.
    const chamado = saudacao.trim() || null;
    if (chamado && !cabeComoNome(chamado)) {
      definirErro("Informe um nome para a saudação de até 100 caracteres.");
      return;
    }
    const mudanca: MudancaDoPerfil = {};
    if (limpo !== perfil.name) mudanca.name = { seen: perfil.name, next: limpo };
    if (chamado !== perfil.preferred_name)
      mudanca.preferred_name = { seen: perfil.preferred_name, next: chamado };
    if (!Object.keys(mudanca).length) {
      nomeAtual.current = perfil.name;
      saudacaoAtual.current = perfil.preferred_name ?? "";
      protecao.fechar();
      return;
    }
    ocupar(true);
    definirErro(null);
    try {
      await salvar(perfil, mudanca);
      protecao.salvo();
    } catch (falha) {
      definirErro(falha instanceof Error ? falha.message : "Não foi possível salvar.");
    } finally {
      ocupar(false);
    }
  }
  async function trocarFoto(arquivo: File) {
    if (!porta?.enviar)
      throw new Error("A troca de foto ainda não está disponível neste aparelho.");
    const id = await porta.enviar(arquivo);
    const visto = consulta.ler() ?? atual;
    await salvar(visto, { photo_id: { seen: visto.photo_id, next: id } });
    definirRecortar(false);
  }
  async function trocarFotoNativa(resultado: { id: string; transferencia: string }) {
    const visto = consulta.ler() ?? atual;
    await salvar(visto, { photo_id: { seen: visto.photo_id, next: resultado.id } });
    definirRecortar(false);
  }
  async function removerFoto() {
    const visto = consulta.ler() ?? atual;
    ocupar(true);
    definirErro(null);
    try {
      await salvar(visto, { photo_id: { seen: visto.photo_id, next: null } });
    } catch (falha) {
      definirErro(falha instanceof Error ? falha.message : "Não foi possível remover a foto.");
    } finally {
      definirRemovendo(false);
      ocupar(false);
    }
  }
  const perguntando = protecao.perguntando || removendo;
  return (
    <Dialogo
      ref={dialogo}
      aria-label="Editar perfil"
      className="conta-editar"
      acionador={acionador}
      onClose={protecao.finalizar}
      onCancel={(evento) => {
        evento.preventDefault();
        if (!removendo) protecao.fechar();
        else if (!ocupado) definirRemovendo(false);
      }}
    >
      <DialogoCabecalho>
        <h2>Editar perfil</h2>
        <Botao
          type="button"
          variante="texto"
          className="botao-icone dialogo-fechar"
          aria-label="Fechar"
          onClick={protecao.fechar}
          disabled={ocupado}
        >
          <Icone nome="fechar" tamanho={18} />
        </Botao>
      </DialogoCabecalho>
      {protecao.perguntando && (
        <DialogoCorpo className="conta-editar-pergunta">
          <PerguntaDeDescarte
            continuarRef={protecao.continuarRef}
            continuar={protecao.continuar}
            descartar={protecao.descartar}
          />
        </DialogoCorpo>
      )}
      {removendo && !protecao.perguntando && (
        <DialogoCorpo className="conta-editar-pergunta">
          <section className="habito-descarte" aria-labelledby="conta-remover-foto">
            <h3 id="conta-remover-foto">Remover a foto?</h3>
            <p>A foto é apagada da conta. Não dá para desfazer.</p>
            <div className="rascunho-acoes habito-acoes">
              <Botao
                ref={voltarRef}
                variante="contorno"
                onClick={() => definirRemovendo(false)}
                disabled={ocupado}
              >
                Voltar
              </Botao>
              <Botao variante="principal" onClick={() => void removerFoto()} carregando={ocupado}>
                Remover foto
              </Botao>
            </div>
          </section>
        </DialogoCorpo>
      )}
      <DialogoCorpo hidden={perguntando}>
        {recortar &&
          (porta?.recorteNativo ? (
            <RecorteNativo
              porta={porta.recorteNativo}
              proporcao={1}
              aplicar={trocarFotoNativa}
              cancelar={() => definirRecortar(false)}
              aoOcupar={ocupar}
            />
          ) : (
            <RecorteDaFoto
              className="conta-recorte"
              classeAcoes="conta-recorte-acoes"
              idArquivo="conta-foto-arquivo"
              aplicar={trocarFoto}
              cancelar={() => definirRecortar(false)}
              aoOcupar={ocupar}
            />
          ))}
        <div hidden={recortar}>
          <div className="conta-perfil-identidade">
            <AvatarDoPerfil perfil={atual} classe="conta-avatar--edicao" />
            <div>
              {haArmazenamento && (
                <>
                  <Botao
                    ref={alterarRef}
                    type="button"
                    variante="texto"
                    onClick={() => definirRecortar(true)}
                    disabled={!porta || ocupado}
                  >
                    Alterar foto
                  </Botao>
                  {!porta && <p>A troca de foto ainda não está disponível neste aparelho.</p>}
                </>
              )}
              {atual.photo_id && (
                <Botao
                  ref={removerRef}
                  type="button"
                  variante="texto"
                  onClick={() => {
                    definirErro(null);
                    definirRemovendo(true);
                  }}
                  disabled={ocupado}
                >
                  Remover foto
                </Botao>
              )}
            </div>
          </div>
          <form id="conta-editar-perfil" className="conta-editar-nome" onSubmit={nomear}>
            <Campo
              id="conta-nome-exibicao"
              rotulo="Nome de exibição"
              value={nome}
              onChange={(evento) => {
                nomeAtual.current = evento.currentTarget.value;
                definirNome(evento.currentTarget.value);
              }}
              maxLength={200}
              required
              disabled={ocupado}
            />
            <Campo
              id="conta-saudacao"
              rotulo="Nome para a saudação"
              aria-describedby="conta-saudacao-regra"
              autoComplete="nickname"
              value={saudacao}
              onChange={(evento) => {
                saudacaoAtual.current = evento.currentTarget.value;
                definirSaudacao(evento.currentTarget.value);
              }}
              maxLength={200}
              disabled={ocupado}
            />
            <p id="conta-saudacao-regra" className="conta-editar-dica">
              Se ficar vazio, a saudação usa o seu nome.
            </p>
          </form>
        </div>
        {erro && <p role="alert">{erro}</p>}
      </DialogoCorpo>
      {!recortar && (
        <DialogoRodape hidden={perguntando}>
          <Botao type="button" variante="texto" onClick={protecao.fechar} disabled={ocupado}>
            Cancelar
          </Botao>
          <Botao
            type="submit"
            form="conta-editar-perfil"
            className="conta-editar-salvar"
            carregando={ocupado}
          >
            Salvar alterações
          </Botao>
        </DialogoRodape>
      )}
    </Dialogo>
  );
}

/** O mesmo comando de Meu perfil, para quem pergunta os mesmos dados noutro lugar. */
export { useEdicaoDoPerfil as useEditarPerfil };

/** A foto de Meu perfil, com o mesmo recorte e o mesmo limite, fora da janela de edição. */
export function FotoDoPerfilNaConfiguracao({
  aoRecortar,
}: {
  /** Quem está em volta esconde o resto enquanto o recorte está aberto. */
  aoRecortar?: (aberto: boolean) => void;
}) {
  const perfil = usePerfilDaConta();
  const porta = usePortaDeFotoDoPerfil();
  const haArmazenamento = useHaArmazenamento();
  const salvar = useEdicaoDoPerfil();
  const [recortar, abrirRecorte] = useState(false);
  const definirRecortar = (aberto: boolean) => {
    abrirRecorte(aberto);
    aoRecortar?.(aberto);
  };
  const [ocupado, definirOcupado] = useState(false);
  const atual = perfil.dados;
  if (!atual) return null;
  async function guardar(id: string) {
    const visto = perfil.ler() ?? atual;
    if (!visto) return;
    await salvar(visto, { photo_id: { seen: visto.photo_id, next: id } });
    definirRecortar(false);
  }
  return (
    <div className="conta-foto-configuracao">
      {!recortar && (
        <div className="conta-perfil-identidade">
          <AvatarDoPerfil perfil={atual} classe="conta-avatar--perfil" />
          {haArmazenamento && (
            <div>
              <Botao variante="suave" disabled={!porta} onClick={() => definirRecortar(true)}>
                <Icone nome="camera" tamanho={18} />
                {atual.photo_id ? "Trocar foto" : "Adicionar foto"}
              </Botao>
              <p>
                {porta
                  ? "JPG ou PNG, até 10 MB."
                  : "A troca de foto ainda não está disponível aqui."}{" "}
                A foto fica visível só na sua conta.
              </p>
            </div>
          )}
        </div>
      )}
      {recortar &&
        (porta?.recorteNativo ? (
          <RecorteNativo
            porta={porta.recorteNativo}
            proporcao={1}
            aplicar={({ id }) => guardar(id)}
            cancelar={() => definirRecortar(false)}
            aoOcupar={definirOcupado}
          />
        ) : (
          <RecorteDaFoto
            className="conta-recorte"
            classeAcoes="conta-recorte-acoes"
            idArquivo="configuracao-foto-arquivo"
            aplicar={async (arquivo) => {
              if (porta?.enviar) await guardar(await porta.enviar(arquivo));
            }}
            cancelar={() => definirRecortar(false)}
            aoOcupar={definirOcupado}
          />
        ))}
      {ocupado && <p role="status">Guardando a foto…</p>}
    </div>
  );
}

/** A linha "Fuso horário" de Meu perfil, com a mesma janela de busca. */
export function FusoNaConfiguracao() {
  const dados = usePerfilDaConta().dados;
  if (!dados) return null;
  return (
    <div className="conta-fuso-configuracao">
      <span>Fuso horário</span>
      <LinhaDoFuso daConta={regiaoConhecida(dados.fuso) ?? FUSO_DE_RESERVA} />
    </div>
  );
}

const ROTULOS_DOS_ATALHOS = {
  portfolio: "Portfólio",
  linkedin: "LinkedIn",
  instagram: "Instagram",
} as const;
const ICONES_DOS_ATALHOS = {
  portfolio: "globo",
  linkedin: "vinculo",
  instagram: "camera",
} as const;
type AtalhoDoPerfil = PerfilDaConta["links"][number];

export function usePessoaDoPerfil() {
  const perfil = usePerfilDaConta();
  const conta = useContaDaPintura().dados;
  // Enquanto o perfil não chega, o nome e o fuso são os da conta. Se ele falhar, não há reserva.
  const dados =
    perfil.dados ?? (conta && !perfil.erro ? { name: conta.nome, fuso: conta.fuso } : null);
  const erro = perfil.erro;
  const regiao = dados ? (regiaoConhecida(dados.fuso) ?? FUSO_DE_RESERVA) : null;
  // Como a pessoa prefere ser chamada vale na saudação, inteiro. O nome da conta não muda.
  const preferido = perfil.dados?.preferred_name;
  return {
    pessoa:
      dados && regiao
        ? { nome: preferido ?? dados.name, inteiro: Boolean(preferido), fuso: regiao }
        : null,
    erro: Boolean(erro),
  };
}

/** Sem atalhos a navegação não monta espaço algum. */
export function AtalhosDoPerfil() {
  const { dados } = usePerfilDaConta();
  const links = dados?.links.filter((link) => link.url !== null) ?? [];
  if (!links.length) return null;
  return (
    <nav aria-label="Atalhos pessoais" className="conta-atalhos-rodape">
      {links.map(
        (link) =>
          link.url && (
            <a
              key={link.type}
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
            >
              <Icone nome={ICONES_DOS_ATALHOS[link.type]} tamanho={15} />
              {ROTULOS_DOS_ATALHOS[link.type]}
            </a>
          ),
      )}
    </nav>
  );
}

function DialogoDoAtalho({
  perfil,
  atalho,
  acionador,
  salvar,
  fechar,
  aoExcluir,
}: {
  perfil: PerfilDaConta;
  atalho: AtalhoDoPerfil;
  acionador: HTMLElement;
  salvar(perfil: PerfilDaConta, changes: MudancaDoPerfil): Promise<void>;
  fechar(): void;
  aoExcluir(atalho: AtalhoDoPerfil): void;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const [endereco, definirEndereco] = useState(atalho.url ?? "");
  const enderecoAtual = useRef(atalho.url ?? "");
  const ocupadoAtual = useRef(false);
  const ocupar = (valor: boolean) => {
    ocupadoAtual.current = valor;
    definirOcupado(valor);
  };
  const protecao = useJanelaComRascunho({
    dialogoRef: dialogo,
    mudou: () => enderecoAtual.current !== (atalho.url ?? ""),
    ocupado: () => ocupadoAtual.current,
    aoFechar: fechar,
  });
  const [erro, definirErro] = useState<string | null>(null);
  const [ocupado, definirOcupado] = useState(false);
  const normalizado = enderecoDoAtalho(endereco, atalho.type);
  useEffect(() => {
    dialogo.current?.showModal();
  }, []);
  async function gravar(url: string | null) {
    ocupar(true);
    definirErro(null);
    try {
      const links = perfil.links.map((item) =>
        item.type === atalho.type ? { ...item, url } : item,
      );
      await salvar(perfil, { links: { seen: perfil.links, next: links } });
      if (url === null && atalho.url !== null) aoExcluir(atalho);
      protecao.salvo();
    } catch (falha) {
      definirErro(falha instanceof Error ? falha.message : "Não foi possível guardar o link.");
    } finally {
      ocupar(false);
    }
  }
  function confirmar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!normalizado) {
      definirErro("Informe um endereço HTTPS válido para este atalho, sem usuário ou senha.");
      return;
    }
    void gravar(normalizado);
  }
  return (
    <Dialogo
      ref={dialogo}
      className="conta-janela-link"
      aria-label={ROTULOS_DOS_ATALHOS[atalho.type]}
      acionador={acionador}
      onClose={protecao.finalizar}
      onCancel={(evento) => {
        evento.preventDefault();
        protecao.fechar();
      }}
    >
      <DialogoCabecalho>
        <h2>{ROTULOS_DOS_ATALHOS[atalho.type]}</h2>
        <Botao
          type="button"
          variante="texto"
          className="botao-icone dialogo-fechar"
          aria-label="Fechar"
          onClick={protecao.fechar}
          disabled={ocupado}
        >
          <Icone nome="fechar" tamanho={18} />
        </Botao>
      </DialogoCabecalho>
      {protecao.perguntando && (
        <DialogoCorpo>
          <PerguntaDeDescarte
            continuarRef={protecao.continuarRef}
            continuar={protecao.continuar}
            descartar={protecao.descartar}
          />
        </DialogoCorpo>
      )}
      <form onSubmit={confirmar} hidden={protecao.perguntando}>
        <DialogoCorpo>
          <Campo
            id="conta-link"
            rotulo="Endereço do link"
            placeholder="https://"
            value={endereco}
            onChange={(evento) => {
              enderecoAtual.current = evento.currentTarget.value;
              definirEndereco(evento.currentTarget.value);
              definirErro(null);
            }}
            maxLength={2048}
            erro={erro ?? undefined}
            disabled={ocupado}
            required
          />
          {normalizado && normalizado !== endereco && (
            <p role="status">Será salvo: {normalizado}</p>
          )}
        </DialogoCorpo>
        <DialogoRodape>
          {atalho.url && (
            <Botao
              type="button"
              variante="texto"
              disabled={ocupado}
              onClick={() => void gravar(null)}
            >
              Excluir link
            </Botao>
          )}
          <Botao
            type="button"
            variante="texto"
            className="dialogo-cancelar"
            disabled={ocupado}
            onClick={protecao.fechar}
          >
            Cancelar
          </Botao>
          <Botao type="submit" className="dialogo-salvar" carregando={ocupado}>
            Guardar link
          </Botao>
        </DialogoRodape>
      </form>
    </Dialogo>
  );
}

export function MeuPerfil({
  children,
  Previa,
  somenteNavegador = false,
}: PreviaDoFuso & { children?: ReactNode; somenteNavegador?: boolean }) {
  const resumo = useCliente().navegacao.endereco === "/ajustes";
  const perfil = usePerfilDaConta();
  const salvar = useEdicaoDoPerfil();
  const doPerfil = useJanelaAberta<{ acionador: HTMLElement; perfil: PerfilDaConta }>();
  const doAtalho = useJanelaAberta<{
    atalho: AtalhoDoPerfil;
    acionador: HTMLElement;
    perfil: PerfilDaConta;
  }>();
  const [excluido, definirExcluido] = useState<AtalhoDoPerfil | null>(null);
  const [erroAtalho, definirErroAtalho] = useState<string | null>(null);
  const [ocupado, definirOcupado] = useState(false);
  const emailDaPintura = useContaDaPintura().dados?.email;
  const dados = perfil.dados;
  const regiao = dados ? (regiaoConhecida(dados.fuso) ?? FUSO_DE_RESERVA) : null;
  if (!dados && perfil.erro && !doPerfil.aberta && !doAtalho.aberta)
    return (
      <TelaEstado
        titulo="Meu perfil"
        descricao="Não foi possível carregar seu perfil."
        icone="erro"
      >
        <Botao variante="contorno" onClick={perfil.tentarDeNovo}>
          Tentar novamente
        </Botao>
        {children}
      </TelaEstado>
    );
  async function guardarOrdem(links: PerfilDaConta["links"]) {
    if (!dados || ocupado) return false;
    definirOcupado(true);
    definirErroAtalho(null);
    try {
      await salvar(dados, { links: { seen: dados.links, next: links } });
      return true;
    } catch (falha) {
      definirErroAtalho(
        falha instanceof Error ? falha.message : "Não foi possível guardar os atalhos.",
      );
      return false;
    } finally {
      definirOcupado(false);
    }
  }
  function mover(indice: number, direcao: -1 | 1) {
    if (!dados) return;
    const destino = indice + direcao;
    if (destino < 0 || destino >= dados.links.length) return;
    const links = [...dados.links];
    const [movido] = links.splice(indice, 1);
    if (!movido) return;
    links.splice(destino, 0, movido);
    void guardarOrdem(links);
  }
  function desfazer() {
    if (!dados || !excluido) return;
    const links = dados.links.map((item) => (item.type === excluido.type ? excluido : item));
    void guardarOrdem(links).then((salvo) => {
      if (salvo) definirExcluido(null);
    });
  }
  return (
    <div className="conta-perfil">
      <Bloco titulo="Meu perfil" icone="perfil" className="conta-identidade">
        {dados ? (
          <>
            <div className="conta-perfil-identidade">
              <AvatarDoPerfil perfil={dados} classe="conta-avatar--perfil" />
              <div>
                <strong>{dados.name}</strong>
                <Botao
                  type="button"
                  variante="contorno"
                  onClick={(evento) =>
                    doPerfil.abrir({ acionador: evento.currentTarget, perfil: dados })
                  }
                >
                  Editar perfil e foto
                </Botao>
              </div>
            </div>
            <dl className="conta-perfil-dados">
              <div>
                <dt>
                  <Icone nome="mail" tamanho={18} />
                  E-mail
                </dt>
                <dd>{dados.email ?? "Endereço não informado"}</dd>
              </div>
              <div>
                <dt>
                  <Icone nome="globo" tamanho={18} />
                  Idioma
                </dt>
                <dd>Português do Brasil</dd>
              </div>
              <div>
                <dt>
                  <Icone nome="relogio-leitura" tamanho={18} />
                  Fuso horário
                </dt>
                <dd>{regiao && <LinhaDoFuso daConta={regiao} Previa={Previa} />}</dd>
              </div>
            </dl>
          </>
        ) : (
          <>
            {emailDaPintura && (
              <dl className="conta-perfil-dados">
                <div>
                  <dt>
                    <Icone nome="mail" tamanho={18} />
                    E-mail
                  </dt>
                  <dd>{emailDaPintura}</dd>
                </div>
              </dl>
            )}
            <Esqueleto rotulo="Carregando perfil…" />
          </>
        )}
        {doPerfil.montar((aberto, fechar) => (
          <DialogoDoPerfil {...aberto} fechar={fechar} salvar={salvar} />
        ))}
        {doAtalho.montar((aberto, fechar) => (
          <DialogoDoAtalho
            {...aberto}
            fechar={fechar}
            salvar={salvar}
            aoExcluir={definirExcluido}
          />
        ))}
        <AvisoDeEmailPendente somenteNavegador={somenteNavegador} />
        {dados && <SugestaoDeFuso Previa={Previa} />}
      </Bloco>
      {dados && !resumo && (
        <Bloco titulo="Links do Painel" icone="vinculo" className="conta-atalhos">
          <ul>
            {dados.links.map((atalho, indice) => (
              <li key={atalho.type}>
                <Botao
                  type="button"
                  variante="texto"
                  className="conta-atalho-editar"
                  onClick={(evento) =>
                    doAtalho.abrir({ atalho, acionador: evento.currentTarget, perfil: dados })
                  }
                >
                  <Icone nome={ICONES_DOS_ATALHOS[atalho.type]} tamanho={20} />
                  <span>{ROTULOS_DOS_ATALHOS[atalho.type]}</span>
                  <Icone nome="editar" tamanho={16} />
                </Botao>
                <Botao
                  type="button"
                  variante="texto"
                  disabled={ocupado || indice === 0}
                  title="Subir"
                  aria-label={`Subir ${ROTULOS_DOS_ATALHOS[atalho.type]}`}
                  onClick={() => mover(indice, -1)}
                >
                  <Icone nome="seta" tamanho={18} className="conta-subir" />
                </Botao>
                <Botao
                  type="button"
                  variante="texto"
                  disabled={ocupado || indice === dados.links.length - 1}
                  title="Descer"
                  aria-label={`Descer ${ROTULOS_DOS_ATALHOS[atalho.type]}`}
                  onClick={() => mover(indice, 1)}
                >
                  <Icone nome="seta" tamanho={18} className="conta-descer" />
                </Botao>
              </li>
            ))}
          </ul>
          {erroAtalho && <p role="alert">{erroAtalho}</p>}
          {excluido && (
            <p role="status">
              Link excluído.{" "}
              <Botao type="button" variante="texto" disabled={ocupado} onClick={desfazer}>
                Desfazer
              </Botao>
            </p>
          )}
        </Bloco>
      )}
      {children && !resumo && (
        <Bloco titulo="Acesso e segurança" icone="protecao">
          {children}
        </Bloco>
      )}
    </div>
  );
}

export function ExcluirConta({ pedir }: { pedir: (senha: string) => Promise<string | null> }) {
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  async function confirmar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    const formulario = evento.currentTarget;
    const senha = String(new FormData(formulario).get("senha") ?? "");
    setEnviando(true);
    setFalha(null);
    try {
      const mensagem = await pedir(senha);
      formulario.reset();
      if (mensagem) setFalha(mensagem);
    } catch {
      setFalha("Não foi possível concluir. Tente novamente.");
    } finally {
      setEnviando(false);
    }
  }
  return (
    <Bloco titulo="Excluir minha conta" icone="lista" className="conta-excluir">
      <p>
        Seus dados e arquivos serão apagados após sete dias. Durante esse prazo, sua conta fica
        suspensa e você pode desistir.
      </p>
      <p>
        Informações enviadas a outros serviços continuam nesses serviços. O fornecedor do banco de
        dados pode manter, por um tempo, um histórico com o que foi apagado.
      </p>
      <form className="entrada-formulario" onSubmit={confirmar}>
        <CampoSenha
          id="senha-exclusao"
          name="senha"
          rotulo="Senha da conta"
          autoComplete="current-password"
          required
        />
        {falha && <p role="alert">{falha}</p>}
        <Botao type="submit" variante="contorno" disabled={enviando}>
          {enviando ? "Enviando…" : "Pedir exclusão"}
        </Botao>
      </form>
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
export { ProvedorDeCapaDoPainel, useImagemDaCapa } from "./lib/capa-interface.tsx";
export type { PortaDeRecorteNativo } from "./lib/recorte-nativo.tsx";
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

function PreviaDaCapa() {
  const { consulta, imagem, foco, gravura } = useImagemDaCapa();
  const capa = consulta.dados;
  if (!capa) return consulta.erro ? null : <Esqueleto rotulo="Carregando prévia…" />;
  if (capa.choice === "sem_imagem") return <p className="conta-sem-imagem">Sem imagem no Painel</p>;
  const foto = capa.choice === "foto_propria" && capa.photo_available && capa.photo && imagem;
  return (
    <img
      className="conta-previa-capa"
      alt={
        foto
          ? "Prévia da foto do Painel"
          : capa.choice === "gravura_2"
            ? "Prévia da serra no Painel"
            : capa.choice === "gravura_1" || capa.choice === "foto_propria"
              ? "Prévia do litoral no Painel"
              : "Prévia da gravura do Painel"
      }
      src={foto || gravura(capa.choice)}
      style={{
        "--foco-capa-x": foto ? foco.focus_x / 100 : 50,
        "--foco-capa-y": foto ? foco.focus_y / 100 : 50,
      }}
    />
  );
}

/** A tela só guarda uma escolha depois de o serviço confirmar seu recibo. */
export function AjustesDeAparencia({ perfil }: { perfil?: ReactNode }) {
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
          : avisoSemConcluir("Sem resposta. Confira a conexão e tente de novo.", falha),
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
            <p role="alert">
              {avisoSemServico(
                "Não foi possível carregar a aparência. Confira a conexão.",
                consulta.erro,
              )}
            </p>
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
      perfil={
        <>
          {cliente.navegacao.endereco === "/ajustes/aparencia" && <PreviaDaCapa />}
          {perfil}
        </>
      }
    >
      <AjusteDaCapa />
    </SecaoDeAparencia>
  );
}
export { type PreviaDoFuso, SugestaoDeFuso } from "./lib/fuso.tsx";
export { mensagemDeSuporte, SecaoDeSuporte } from "./lib/suporte.tsx";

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
        .catch((causa) => {
          aplicarAparencia(document.documentElement, anterior);
          definirErro(avisoSemConcluir("Sem resposta. Confira a conexão e tente de novo.", causa));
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
