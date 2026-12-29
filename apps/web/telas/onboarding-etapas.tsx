"use client";

/**
 * O que cada tela do primeiro acesso mostra. Cada uma lê o estado verdadeiro da sua parte; o
 * andamento é gravado por quem chama.
 */
import { lerProduto } from "@app/base/produto";
import { FalhaDeDados } from "@app/cliente/dados";
import { useConsulta, useProtegerRascunho } from "@app/cliente/interface";
import { situacaoDoCofre } from "@app/cofre/contrato";
import { respostaContas } from "@app/conexoes/contrato";
import {
  FotoDoPerfilNaConfiguracao,
  FusoNaConfiguracao,
  SemEnvioDeEmail,
  useEditarPerfil,
  useMinhaConta,
  usePerfilDaConta,
} from "@app/conta/interface";
import { type BlocoDoPainel, useAreas, useBlocosDoPainel } from "@app/painel/interface";
import { Botao, Campo, Icone, type NomeIcone, Selecao } from "@app/ui";
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import {
  acessosDaConta,
  cofreJaFeito,
  contasProntas,
  type Etapa,
  type Progresso,
  resumoDasContas,
  type Tela,
} from "./onboarding-regras.ts";

export interface ServicoDaConta {
  servico: string;
  entrada?: "autorizacao" | "chave" | undefined;
}

/** Onde se conecta uma conta: a tela de conexões no site, o navegador no aplicativo. */
export interface PortaDasContas {
  /** Recusa quando não conseguir abrir. */
  abrir(servico?: ServicoDaConta): unknown;
}

/** O que foi escrito e ainda não gravado sobrevive a voltar uma etapa. */
export interface Rascunho {
  nome?: string | undefined;
  preferido?: string | undefined;
  blocos?: ReadonlyMap<string, boolean> | undefined;
}

export interface DaEtapa {
  vista: Exclude<Tela, "fim">;
  /** A primeira tela desta vinda. */
  naChegada: Tela | null;
  etapa: Etapa;
  etapas: readonly Etapa[];
  progresso: Progresso;
  registros: readonly BlocoDoPainel[];
  contas: PortaDasContas;
  ocupado: boolean;
  /** Gravando o que foi escrito para sair. */
  saindo: boolean;
  /** O recorte da foto está aberto. */
  recortando: boolean;
  mudarRecortando(aberto: boolean): void;
  rascunho: Rascunho;
  mudarRascunho(parte: Rascunho): void;
  avancar(): void;
  pular(): void;
  irPara(etapa: Etapa): void;
  sair(): void;
  abrirCofre(): void;
  terminar(): void;
  moldura(tela: { titulo: string; explicacao?: ReactNode; conteudo: ReactNode }): ReactNode;
}

const lerCofre = (valor: unknown) => situacaoDoCofre.parse(valor);
const useCofre = () =>
  useConsulta("situacaoDoCofre", { mudaComDia: false, validar: lerCofre }).dados?.state;
const lerContas = (valor: unknown) => respostaContas.parse(valor);
const useContas = () => useConsulta("contasConectadas", { mudaComDia: false, validar: lerContas });

export function EtapaDaTela(props: DaEtapa) {
  if (props.vista === "retomar") return <Retomar {...props} />;
  switch (props.vista) {
    case "boas_vindas":
      return <BoasVindas {...props} />;
    case "perfil":
      return <Perfil {...props} />;
    case "painel":
      return <Blocos {...props} />;
    case "cofre":
      return <Cofre {...props} />;
    case "contas":
      return <Contas {...props} />;
    case "revisao":
      return <Revisao {...props} />;
  }
}

function BoasVindas({ etapas, ocupado, saindo, avancar, sair, moldura }: DaEtapa) {
  const itens: [NomeIcone, string][] = [["aparencia", "Escolha o que aparece no Painel."]];
  if (etapas.includes("cofre")) itens.push(["permissao", "Proteja o seu Cofre."]);
  if (etapas.includes("contas")) itens.push(["calendario", "Conecte as suas contas."]);
  return moldura({
    titulo: `Boas-vindas ao ${lerProduto().nome}`,
    explicacao: "Em poucos passos, a sua primeira tela fica pronta.",
    conteudo: (
      <>
        <ul className="configuracao-promessas">
          {itens.map(([icone, texto]) => (
            <li key={texto}>
              <Icone nome={icone} tamanho={18} />
              {texto}
            </li>
          ))}
        </ul>
        <div className="moldura-acoes">
          <Botao variante="horizonte" carregando={ocupado} onClick={avancar}>
            <Icone nome="seta" tamanho={16} />
            Vamos começar
          </Botao>
          <Botao variante="texto" carregando={saindo} onClick={sair}>
            {saindo ? "Guardando…" : "Prefiro explorar primeiro"}
          </Botao>
        </div>
      </>
    ),
  });
}

const SEM_SERVICO = new Set(["indisponivel", "sem_internet", "sem_resposta"]);

function useGravarPerfil() {
  const perfil = usePerfilDaConta();
  const salvarPerfil = useEditarPerfil();
  return async (nome: string, comoChamar: string) => {
    const visto = perfil.ler() ?? perfil.dados;
    if (!visto) throw new Error("Seu perfil ainda está carregando. Tente de novo.");
    const limpo = nome.trim();
    if (!limpo) throw new Error("Escreva seu nome para continuar.");
    const chamado = comoChamar.trim() || null;
    const mudanca: Record<string, { seen: unknown; next: unknown }> = {};
    if (limpo !== visto.name) mudanca.name = { seen: visto.name, next: limpo };
    if (chamado !== visto.preferred_name)
      mudanca.preferred_name = { seen: visto.preferred_name, next: chamado };
    if (Object.keys(mudanca).length) await salvarPerfil(visto, mudanca);
  };
}

/** O que foi escrito e ainda não gravado, para quem sai no meio. */
export function useGravarRascunho(rascunho: Rascunho, registros: readonly BlocoDoPainel[]) {
  const perfil = usePerfilDaConta();
  const gravarPerfil = useGravarPerfil();
  const gravarBlocos = useGravarBlocos(useBlocosDoPainel(registros), registros);
  return async () => {
    const atual = perfil.ler() ?? perfil.dados;
    if (atual && (rascunho.nome !== undefined || rascunho.preferido !== undefined))
      await gravarPerfil(
        rascunho.nome ?? atual.name,
        rascunho.preferido ?? atual.preferred_name ?? "",
      );
    if (rascunho.blocos) await gravarBlocos(rascunho.blocos);
  };
}

function Perfil(props: DaEtapa) {
  const { ocupado, rascunho, mudarRascunho, avancar, pular, moldura } = props;
  const { recortando, mudarRecortando } = props;
  const perfil = usePerfilDaConta();
  const gravarPerfil = useGravarPerfil();
  // Saindo da etapa, o recorte fecha junto.
  useEffect(() => () => mudarRecortando(false), [mudarRecortando]);
  const [erro, setErro] = useState<string | null>(null);
  const [semServico, setSemServico] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const atual = perfil.dados;
  const nome = rascunho.nome ?? atual?.name ?? "";
  const preferido = rascunho.preferido ?? atual?.preferred_name ?? "";
  useProtegerRascunho(
    Boolean(atual && (nome !== atual.name || preferido !== (atual.preferred_name ?? ""))),
  );

  async function guardar(comoChamar: string) {
    setSalvando(true);
    setErro(null);
    setSemServico(false);
    try {
      await gravarPerfil(nome, comoChamar);
      mudarRascunho({ nome: undefined, preferido: undefined });
      avancar();
    } catch (falha) {
      const fora = falha instanceof FalhaDeDados && SEM_SERVICO.has(falha.codigo);
      setSemServico(fora);
      setErro(
        fora
          ? "Nome, foto e fuso precisam de internet. O que você escreveu continua aqui."
          : falha instanceof Error
            ? falha.message
            : "Não foi possível salvar seu perfil.",
      );
    } finally {
      setSalvando(false);
    }
  }

  return moldura({
    titulo: "Seu perfil",
    explicacao: "Escolha o nome que aparece na saudação. A foto fica visível só na sua conta.",
    conteudo: !atual ? (
      perfil.erro ? (
        <div role="alert">
          <p>Nome, foto e fuso precisam de internet.</p>
          <div className="moldura-acoes">
            <Botao variante="contorno" onClick={perfil.tentarDeNovo}>
              Tentar de novo
            </Botao>
            <Botao variante="texto" onClick={pular}>
              Decidir depois
            </Botao>
          </div>
        </div>
      ) : (
        <p role="status">Carregando seu perfil…</p>
      )
    ) : (
      <>
        <FotoDoPerfilNaConfiguracao aoRecortar={mudarRecortando} />
        {/* Com o recorte aberto, o formulário sai: "Continuar" ali perderia a foto. */}
        <div hidden={recortando}>
          <form
            className="configuracao-formulario"
            onSubmit={(evento) => {
              evento.preventDefault();
              void guardar(preferido);
            }}
          >
            <Campo
              id="configuracao-nome"
              rotulo="Nome completo"
              icone="perfil"
              autoComplete="name"
              maxLength={200}
              required
              value={nome}
              onChange={(evento) => mudarRascunho({ nome: evento.currentTarget.value })}
            />
            <Campo
              id="configuracao-preferido"
              rotulo="Nome para a saudação"
              autoComplete="nickname"
              maxLength={200}
              value={preferido}
              onChange={(evento) => mudarRascunho({ preferido: evento.currentTarget.value })}
            />
            <FusoNaConfiguracao />
            {erro && <p role="alert">{erro}</p>}
            <div className="moldura-acoes">
              <Botao type="submit" variante="horizonte" carregando={salvando || ocupado}>
                Continuar
              </Botao>
              <Botao type="button" variante="texto" onClick={() => void guardar("")}>
                Usar só o nome
              </Botao>
              {semServico && (
                <Botao type="button" variante="texto" onClick={pular}>
                  Seguir sem mudar
                </Botao>
              )}
            </div>
          </form>
        </div>
      </>
    ),
  });
}

/** Uma escolha por área; Finanças liga e desliga os dois blocos dela. */
const AREAS_DO_PAINEL: {
  modulo: string;
  nome: string;
  descricao: string;
  icone: NomeIcone;
  blocos: string[];
}[] = [
  {
    modulo: "agenda",
    nome: "Agenda",
    descricao: "Reuniões e horários do dia",
    icone: "calendario",
    blocos: ["agenda"],
  },
  {
    modulo: "tarefas",
    nome: "Tarefas",
    descricao: "Entregas e prazos",
    icone: "tarefas",
    blocos: ["tarefas"],
  },
  {
    modulo: "projetos",
    nome: "Projetos",
    descricao: "Pastas e progresso",
    icone: "pastas",
    blocos: ["projetos"],
  },
  {
    modulo: "habitos",
    nome: "Hábitos",
    descricao: "Prática da semana",
    icone: "alvo",
    blocos: ["habitos"],
  },
  {
    modulo: "financas",
    nome: "Finanças",
    descricao: "Saldo, despesas e orçamento",
    icone: "carteira",
    blocos: ["financas", "orcamento"],
  },
];

function useGravarBlocos(
  blocos: ReturnType<typeof useBlocosDoPainel>,
  registros: readonly BlocoDoPainel[],
) {
  return async (escolhidos: ReadonlyMap<string, boolean>) => {
    const escolhas = new Map<string, boolean>();
    for (const area of AREAS_DO_PAINEL) {
      const escolha = escolhidos.get(area.modulo);
      if (escolha === undefined) continue;
      for (const id of area.blocos)
        if (registros.some((registro) => registro.id === id)) escolhas.set(id, escolha);
    }
    if (escolhas.size) await blocos.salvar(escolhas);
  };
}

function Blocos(props: DaEtapa) {
  const { registros, ocupado, rascunho, mudarRascunho, avancar, pular, moldura } = props;
  const { desativadas } = useAreas();
  const blocos = useBlocosDoPainel(registros);
  const gravarBlocos = useGravarBlocos(blocos, registros);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const areas = AREAS_DO_PAINEL.filter(
    (area) =>
      !desativadas.has(area.modulo) &&
      area.blocos.some((id) => registros.some((registro) => registro.id === id)),
  );
  const marcada = (area: (typeof AREAS_DO_PAINEL)[number]) =>
    rascunho.blocos?.get(area.modulo) ?? area.blocos.some((id) => blocos.visiveis?.has(id));

  async function guardar() {
    setSalvando(true);
    setErro(null);
    try {
      if (rascunho.blocos) await gravarBlocos(rascunho.blocos);
      mudarRascunho({ blocos: undefined });
      avancar();
    } catch (falha) {
      setErro(
        falha instanceof FalhaDeDados && SEM_SERVICO.has(falha.codigo)
          ? "Os blocos precisam de internet. Suas escolhas continuam marcadas."
          : falha instanceof Error
            ? falha.message
            : "Não foi possível guardar os blocos.",
      );
    } finally {
      setSalvando(false);
    }
  }

  return moldura({
    titulo: "O que você quer ver?",
    explicacao: "A Visão geral já vem pronta. Escolha os primeiros blocos ou personalize depois.",
    conteudo: (
      <>
        {!blocos.visiveis ? (
          blocos.erro ? (
            <div role="alert">
              <p>Não foi possível carregar os blocos.</p>
              <Botao variante="texto" onClick={blocos.tentarDeNovo}>
                Tentar de novo
              </Botao>
            </div>
          ) : (
            <p role="status">Carregando os blocos…</p>
          )
        ) : (
          <ul className="configuracao-cartoes">
            {areas.map((area) => (
              <li key={area.modulo}>
                <Selecao
                  rotulo={area.nome}
                  aria-label={area.nome}
                  aria-describedby={`configuracao-${area.modulo}`}
                  checked={marcada(area)}
                  onChange={(evento) =>
                    mudarRascunho({
                      blocos: new Map(rascunho.blocos).set(
                        area.modulo,
                        evento.currentTarget.checked,
                      ),
                    })
                  }
                  conteudo={
                    <span className="configuracao-cartao">
                      <span className="configuracao-cartao-nome">
                        <Icone nome={area.icone} tamanho={18} />
                        <strong>{area.nome}</strong>
                      </span>
                      <span id={`configuracao-${area.modulo}`}>{area.descricao}</span>
                    </span>
                  }
                />
              </li>
            ))}
          </ul>
        )}
        {erro && <p role="alert">{erro}</p>}
        <div className="moldura-acoes">
          <Botao
            variante="horizonte"
            carregando={salvando || ocupado}
            disabled={!blocos.visiveis}
            onClick={() => void guardar()}
          >
            Continuar
          </Botao>
          <Botao variante="texto" onClick={pular}>
            Decidir depois
          </Botao>
        </div>
      </>
    ),
  });
}

/** Nenhum campo do Cofre entra aqui: a senha é criada na página dele (ADR 0047). */
function Cofre(props: DaEtapa) {
  const { ocupado, avancar, pular, abrirCofre, moldura, progresso, vista, naChegada } = props;
  const estado = useCofre();
  const pronto = estado === "confirmed";
  const segue = pronto && cofreJaFeito(progresso, vista, naChegada);
  const seguiu = useRef(false);
  useEffect(() => {
    if (!segue || seguiu.current) return;
    seguiu.current = true;
    avancar();
  }, [segue, avancar]);
  return moldura({
    titulo: pronto ? "Seu Cofre está pronto" : "Proteja o seu Cofre",
    explicacao:
      "O Cofre guarda suas senhas e notas sigilosas, com uma senha diferente da senha da conta.",
    conteudo: (
      <>
        {!pronto && (
          <p className="moldura-aviso">
            <Icone nome="permissao" tamanho={18} />
            Sem a senha do Cofre e a chave de recuperação, os itens guardados não voltam.
          </p>
        )}
        {estado === "unconfirmed" && <p role="status">Falta confirmar a chave de recuperação.</p>}
        <div className="moldura-acoes">
          {pronto ? (
            <Botao variante="horizonte" carregando={ocupado} onClick={avancar}>
              Continuar
            </Botao>
          ) : (
            <>
              <Botao variante="horizonte" carregando={ocupado} onClick={abrirCofre}>
                {estado === "unconfirmed" ? "Terminar a senha do Cofre" : "Criar a senha do Cofre"}
              </Botao>
              <Botao variante="texto" onClick={pular}>
                Configurar o Cofre depois
              </Botao>
            </>
          )}
        </div>
      </>
    ),
  });
}

type ContaNaLista = ReturnType<typeof respostaContas.parse>["conexoes"][number];

/** O que a conta liberou: as áreas do Google, ou a lista do que o outro serviço pode. */
function Acessos({ permissoes }: { permissoes: ContaNaLista["permissoes"] }) {
  const areas = acessosDaConta(permissoes);
  if (areas.length)
    return (
      <dl>
        {areas.map(({ nome, acesso }) => (
          <div key={nome}>
            <dt>{nome}</dt>
            <dd data-sem={acesso === "Sem acesso" || undefined}>{acesso}</dd>
          </div>
        ))}
      </dl>
    );
  const liberado = permissoes.filter((item) => item.concedida && !item.desligada);
  return liberado.length ? (
    <ul className="configuracao-liberado">
      {liberado.map((item) => (
        <li key={item.id}>{item.nome}</li>
      ))}
    </ul>
  ) : (
    <p role="status">Nenhum acesso liberado.</p>
  );
}

const PARADAS_NO_MEIO: Partial<Record<ContaNaLista["situacao"], string>> = {
  precisa_reconectar: "Precisa reconectar.",
  conectando: "Conectando…",
  desconectando: "Desconectando…",
};

const SEM_NAVEGADOR = "Não foi possível abrir o navegador. Tente de novo.";

function Contas({ ocupado, contas, avancar, pular, moldura }: DaEtapa) {
  const consulta = useContas();
  const dados = consulta.dados;
  const conexoes = dados?.conexoes ?? [];
  const prontas = contasProntas(conexoes).length;
  const todasParadas =
    conexoes.length > 0 && conexoes.every((conta) => conta.situacao === "precisa_reconectar");
  const [semNavegador, setSemNavegador] = useState(false);
  async function abrir(servico?: ServicoDaConta) {
    setSemNavegador(false);
    try {
      await contas.abrir(servico);
    } catch {
      setSemNavegador(true);
    }
  }
  const titulo = todasParadas
    ? "Conexão interrompida"
    : prontas > 1
      ? "Contas conectadas"
      : prontas === 1
        ? "Conta conectada"
        : "Suas contas";

  return moldura({
    titulo,
    explicacao:
      conexoes.length === 0
        ? "Conecte o que quiser trazer para cá. Você decide o que cada conta pode fazer."
        : todasParadas
          ? "A conexão parou de funcionar. Sua configuração continua salva."
          : prontas
            ? "Confira os acessos que você autorizou. Se quiser, conecte também outra conta."
            : "Veja a situação de cada conta. Você pode seguir e rever depois, em Ajustes.",
    conteudo: !dados ? (
      consulta.erro ? (
        <div role="alert">
          <p>Sem resposta. Você pode conectar depois, em Ajustes.</p>
          <div className="moldura-acoes">
            <Botao variante="contorno" onClick={consulta.tentarDeNovo}>
              Tentar de novo
            </Botao>
            <Botao variante="texto" onClick={pular}>
              Continuar sem conectar
            </Botao>
          </div>
        </div>
      ) : (
        <p role="status">Carregando suas contas…</p>
      )
    ) : conexoes.length === 0 ? (
      <>
        {dados.servicos.length === 0 ? (
          <p role="status">Não há serviço para conectar agora.</p>
        ) : (
          <ul className="configuracao-lista">
            {dados.servicos.map((servico) => (
              <Linha
                key={servico.servico}
                icone={servico.icone ?? "plug"}
                titulo={servico.nome}
                detalhe={servico.descricao}
                abrir={() => void abrir(servico)}
              />
            ))}
          </ul>
        )}
        {semNavegador && <p role="alert">{SEM_NAVEGADOR}</p>}
        <div className="moldura-acoes">
          <Botao variante="texto" carregando={ocupado} onClick={pular}>
            {dados.servicos.length === 0 ? "Continuar" : "Agora não"}
          </Botao>
        </div>
      </>
    ) : (
      <>
        <ul className="configuracao-lista">
          {conexoes.map((conta) => (
            <li key={conta.id} className="configuracao-conta">
              <p>
                <strong>{conta.nome}</strong>
                <small>{conta.rotulo}</small>
              </p>
              {PARADAS_NO_MEIO[conta.situacao] ? (
                <p role="status">{PARADAS_NO_MEIO[conta.situacao]}</p>
              ) : (
                <Acessos permissoes={conta.permissoes} />
              )}
            </li>
          ))}
        </ul>
        {semNavegador && <p role="alert">{SEM_NAVEGADOR}</p>}
        <Botao variante="suave" onClick={() => void abrir()}>
          <Icone nome="mais" tamanho={16} />
          Conectar outra conta
        </Botao>
        <p className="moldura-aviso">
          <Icone nome="protecao" tamanho={18} />
          {todasParadas
            ? "Se preferir, reconecte depois em Ajustes."
            : "Toda alteração ainda pede sua confirmação."}
        </p>
        <div className="moldura-acoes">
          {todasParadas ? (
            <>
              <Botao variante="horizonte" onClick={() => void abrir()}>
                Tentar de novo
              </Botao>
              <Botao variante="texto" carregando={ocupado} onClick={pular}>
                Continuar sem conectar
              </Botao>
            </>
          ) : (
            <>
              <Botao variante="horizonte" carregando={ocupado} onClick={avancar}>
                <Icone nome="seta" tamanho={16} />
                Revisar e começar
              </Botao>
              <Botao variante="texto" onClick={() => void abrir()}>
                Rever acessos
              </Botao>
            </>
          )}
        </div>
      </>
    ),
  });
}

function Linha({
  icone,
  titulo,
  detalhe,
  feita = false,
  abrir,
}: {
  icone: NomeIcone;
  titulo: string;
  detalhe: string;
  feita?: boolean;
  abrir(): void;
}) {
  return (
    <li>
      <button
        type="button"
        className="configuracao-linha"
        data-feita={feita || undefined}
        onClick={abrir}
      >
        <span className="configuracao-linha-icone">
          <Icone nome={icone} tamanho={18} />
        </span>
        <span>
          <strong>{titulo}</strong>
          <small>{detalhe}</small>
        </span>
        <Icone nome={feita ? "concluido" : "avancar"} tamanho={18} />
        {feita && <span className="leitor">, concluída</span>}
      </button>
    </li>
  );
}

type DaLinha = { feita: boolean; marcar: boolean; abrir(): void };

function LinhaDoPerfil({ feita, marcar, abrir }: DaLinha) {
  const atual = usePerfilDaConta().dados;
  return (
    <Linha
      icone="perfil"
      titulo="Seu perfil"
      detalhe={feita && atual ? (atual.preferred_name ?? atual.name) : "Nome, foto e fuso horário"}
      feita={marcar && feita}
      abrir={abrir}
    />
  );
}

function LinhaDoPainel({
  registros,
  feita,
  marcar,
  abrir,
}: DaLinha & { registros: readonly BlocoDoPainel[] }) {
  const { perfil } = useBlocosDoPainel(registros);
  return (
    <Linha
      icone="painel"
      titulo="Sua página inicial"
      detalhe={perfil ?? "Visão geral"}
      feita={marcar && feita}
      abrir={abrir}
    />
  );
}

function LinhaDoCofre({ marcar, abrir }: DaLinha) {
  const estado = useCofre();
  return (
    <Linha
      icone="permissao"
      titulo="Cofre"
      detalhe={
        estado === "confirmed"
          ? "Pronto"
          : estado === "unconfirmed"
            ? "Falta confirmar a chave de recuperação"
            : "Configurar a senha do Cofre"
      }
      feita={marcar && estado === "confirmed"}
      abrir={abrir}
    />
  );
}

function LinhaDasContas({ marcar, abrir }: DaLinha) {
  const conexoes = useContas().dados?.conexoes ?? [];
  return (
    <Linha
      icone="plug"
      titulo="Suas contas"
      detalhe={resumoDasContas(conexoes)}
      feita={marcar && contasProntas(conexoes).length > 0}
      abrir={abrir}
    />
  );
}

/** Uma linha por etapa, com o estado de verdade. `marcar` mostra o que já está feito. */
function Resumo({ etapas, progresso, registros, irPara, marcar }: DaEtapa & { marcar: boolean }) {
  return (
    <ul className="configuracao-lista">
      {etapas.map((etapa) => {
        const linha = {
          feita: progresso.completed_steps.includes(etapa),
          marcar,
          abrir: () => irPara(etapa),
        };
        if (etapa === "perfil") return <LinhaDoPerfil key={etapa} {...linha} />;
        if (etapa === "painel")
          return <LinhaDoPainel key={etapa} registros={registros} {...linha} />;
        if (etapa === "cofre") return <LinhaDoCofre key={etapa} {...linha} />;
        if (etapa === "contas") return <LinhaDasContas key={etapa} {...linha} />;
        return null;
      })}
    </ul>
  );
}

function Revisao(props: DaEtapa) {
  const { etapas, progresso, ocupado, terminar, moldura } = props;
  const conta = useMinhaConta().dados;
  const semEnvio = useContext(SemEnvioDeEmail);
  const faltando = etapas.some(
    (etapa) => etapa !== "revisao" && !progresso.completed_steps.includes(etapa),
  );
  return moldura({
    titulo: faltando ? "Comece no seu ritmo" : "Confira sua configuração",
    explicacao: faltando
      ? "A Visão geral já vem pronta. Você pode terminar o que falta agora ou depois, em Ajustes."
      : "Confira antes de começar. Toque em um item para voltar à etapa dele.",
    conteudo: (
      <>
        <Resumo {...props} marcar={false} />
        {conta && !conta.emailConfirmado && !semEnvio && (
          <p className="moldura-aviso">
            <Icone nome="mail" tamanho={18} />
            Confirme seu e-mail pelo link que enviamos para {conta.email}.
          </p>
        )}
        <div className="moldura-acoes">
          <Botao variante="horizonte" carregando={ocupado} onClick={terminar}>
            <Icone nome="seta" tamanho={16} />
            Abrir meu dia
          </Botao>
        </div>
      </>
    ),
  });
}

function Retomar(props: DaEtapa) {
  const { irPara, etapa, sair, moldura } = props;
  return moldura({
    titulo: "Voltar de onde parou",
    explicacao: "Seu progresso está salvo. Você pode retomar a configuração ou usar o app agora.",
    conteudo: (
      <>
        <Resumo {...props} marcar />
        <div className="moldura-acoes">
          <Botao variante="horizonte" onClick={() => irPara(etapa)}>
            Retomar configuração
          </Botao>
          <Botao variante="texto" onClick={sair}>
            Usar o app agora
          </Botao>
        </div>
      </>
    ),
  });
}
