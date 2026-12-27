"use client";

import { fuso, nomeDoFuso } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import {
  Bloco,
  Botao,
  Campo,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  Icone,
  TelaEstado,
} from "@app/ui";
import {
  createContext,
  type FormEvent,
  type MouseEventHandler,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { type PerfilDaConta, respostaDoPerfil, respostaMinhaConta } from "./contrato.ts";
import { iniciaisDoNome } from "./dominio.ts";
import { RecorteDaFoto } from "./lib/recorte-da-foto.tsx";
import "./lib/conta.css";

export interface PortaDeFotoDoPerfil {
  enviar(arquivo: File): Promise<string>;
  ler(id: string, sinal: AbortSignal): Promise<string>;
}

const ContextoDaFoto = createContext<PortaDeFotoDoPerfil | null>(null);
export function ProvedorDeFotoDoPerfil({
  porta,
  children,
}: {
  porta: PortaDeFotoDoPerfil;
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

export function useMinhaConta() {
  const consulta = useConsulta("minhaConta", {
    validade: 60_000,
    mudaComDia: false,
    validar: validarMinhaConta,
  });
  const conta = consulta.dados;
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
  const [nome, definirNome] = useState(perfil.name);
  const [recortar, definirRecortar] = useState(false);
  const [ocupado, definirOcupado] = useState(false);
  const [erro, definirErro] = useState<string | null>(null);
  const [anterior, definirAnterior] = useState<string | null>(null);
  useEffect(() => {
    dialogo.current?.showModal();
  }, []);
  const atual = consulta.dados ?? perfil;

  async function nomear(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const limpo = nome.trim();
    if (!limpo || [...limpo].length > 100 || !limpo.isWellFormed() || /[\p{Cc}]/u.test(limpo)) {
      definirErro("Informe um nome de até 100 caracteres.");
      return;
    }
    if (limpo === perfil.name) {
      dialogo.current?.close();
      return;
    }
    definirOcupado(true);
    definirErro(null);
    try {
      await salvar(perfil, { name: { seen: perfil.name, next: limpo } });
      dialogo.current?.close();
    } catch (falha) {
      definirErro(falha instanceof Error ? falha.message : "Não foi possível salvar.");
    } finally {
      definirOcupado(false);
    }
  }
  async function trocarFoto(arquivo: File) {
    if (!porta) throw new Error("A troca de foto ainda não está disponível neste aparelho.");
    const id = await porta.enviar(arquivo);
    const visto = consulta.ler() ?? atual;
    await salvar(visto, { photo_id: { seen: visto.photo_id, next: id } });
    definirAnterior(visto.photo_id);
    definirRecortar(false);
  }
  async function definirFoto(id: string | null) {
    const visto = consulta.ler() ?? atual;
    definirOcupado(true);
    definirErro(null);
    try {
      await salvar(visto, { photo_id: { seen: visto.photo_id, next: id } });
      definirAnterior(id === null ? visto.photo_id : null);
    } catch (falha) {
      definirErro(falha instanceof Error ? falha.message : "Não foi possível alterar a foto.");
    } finally {
      definirOcupado(false);
    }
  }
  return (
    <Dialogo
      ref={dialogo}
      aria-label="Editar perfil"
      acionador={acionador}
      onClose={fechar}
      onCancel={(evento) => {
        if (ocupado) evento.preventDefault();
      }}
    >
      <DialogoCabecalho>
        <h2>Editar perfil</h2>
        <Botao
          type="button"
          variante="texto"
          className="botao-icone"
          aria-label="Fechar"
          onClick={() => dialogo.current?.close()}
          disabled={ocupado}
        >
          <Icone nome="fechar" tamanho={18} />
        </Botao>
      </DialogoCabecalho>
      <DialogoCorpo>
        {recortar ? (
          <RecorteDaFoto
            aplicar={trocarFoto}
            cancelar={() => definirRecortar(false)}
            aoOcupar={definirOcupado}
          />
        ) : (
          <>
            <div className="conta-perfil-identidade">
              <AvatarDoPerfil perfil={atual} classe="conta-avatar--edicao" />
              <div>
                <Botao
                  type="button"
                  variante="texto"
                  onClick={() => definirRecortar(true)}
                  disabled={!porta || ocupado}
                >
                  Alterar foto
                </Botao>
                {!porta && <p>A troca de foto ainda não está disponível neste aparelho.</p>}
                {atual.photo_id && (
                  <Botao
                    type="button"
                    variante="texto"
                    onClick={() => void definirFoto(null)}
                    disabled={ocupado}
                  >
                    Remover foto
                  </Botao>
                )}
                {anterior && (
                  <Botao
                    type="button"
                    variante="texto"
                    onClick={() => void definirFoto(anterior)}
                    disabled={ocupado}
                  >
                    Desfazer remoção
                  </Botao>
                )}
              </div>
            </div>
            <form id="conta-editar-perfil" onSubmit={nomear}>
              <Campo
                id="conta-nome-exibicao"
                rotulo="Nome de exibição"
                value={nome}
                onChange={(evento) => definirNome(evento.currentTarget.value)}
                maxLength={200}
                required
                disabled={ocupado}
              />
            </form>
          </>
        )}
        {erro && <p role="alert">{erro}</p>}
      </DialogoCorpo>
      {!recortar && (
        <DialogoRodape>
          <Botao
            type="button"
            variante="texto"
            onClick={() => dialogo.current?.close()}
            disabled={ocupado}
          >
            Cancelar
          </Botao>
          <Botao type="submit" form="conta-editar-perfil" carregando={ocupado}>
            Salvar alterações
          </Botao>
        </DialogoRodape>
      )}
    </Dialogo>
  );
}

export function MeuPerfil({ children }: { children?: ReactNode }) {
  const { dados: conta, erro, tentarDeNovo } = useMinhaConta();
  const perfil = usePerfilDaConta();
  const salvar = useEdicaoDoPerfil();
  const [acionador, definirAcionador] = useState<HTMLElement | null>(null);
  const { relogio } = useCliente();
  const dados = conta;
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
  const nomeDaRegiao = dados?.fuso && nomeDoFuso(dados.fuso, relogio.agora());
  return (
    <Bloco titulo="Meu perfil" icone="perfil" className="conta-perfil">
      {perfil.dados && (
        <>
          <div className="conta-perfil-identidade">
            <AvatarDoPerfil perfil={perfil.dados} classe="conta-avatar--perfil" />
            <div>
              <strong>{perfil.dados.name}</strong>
              <Botao
                type="button"
                variante="texto"
                onClick={(evento) => definirAcionador(evento.currentTarget)}
              >
                Editar perfil e foto
              </Botao>
            </div>
          </div>
          {acionador && (
            <DialogoDoPerfil
              perfil={perfil.dados}
              acionador={acionador}
              fechar={() => definirAcionador(null)}
              salvar={salvar}
            />
          )}
        </>
      )}
      {dados ? (
        <dl>
          <dt>Nome</dt>
          <dd>{dados.nome}</dd>
          <dt>E-mail</dt>
          <dd>{dados.email}</dd>
          <dt>Fuso horário</dt>
          <dd>{nomeDaRegiao}</dd>
        </dl>
      ) : (
        <Esqueleto rotulo="Carregando perfil…" />
      )}
      {children}
    </Bloco>
  );
}

export { BaixarMeusDados, type EstadoDoPacote, type PortaDoPacote } from "./lib/baixar-dados.tsx";
