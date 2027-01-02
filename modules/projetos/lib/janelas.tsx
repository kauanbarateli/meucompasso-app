/** As janelas de Projetos: nome, exclusão, ligar uma tarefa e criar uma tarefa no projeto. */
import { useCliente, useJanelaComRascunho } from "@app/cliente/interface";
import {
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
  PerguntaDeDescarte,
  Selecao,
} from "@app/ui";
import {
  type FormEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { type CenaDaPasta, LIMITES } from "../contrato.ts";
import { CapasDaPasta } from "./capa-gravuras.tsx";
import type { TarefaNaTela } from "./consultar.ts";
import { useEnvio } from "./envio.ts";
import { useLocalPhoto } from "./foto-local.tsx";
import { useProjetosNoMac } from "./no-mac.tsx";
import { tarefasSemProjeto } from "./textos.ts";

export function Moldura({
  titulo,
  acionador,
  noAr,
  aoFechar,
  aoEnviar,
  rodape,
  children,
  mudou = () => false,
}: {
  titulo: string;
  acionador: HTMLElement;
  noAr: RefObject<boolean>;
  aoFechar: () => void;
  aoEnviar: (fechar: () => void) => void;
  rodape: (fechar: () => void) => ReactNode;
  children: ReactNode;
  mudou?: (dialogo: HTMLDialogElement | null) => boolean;
}) {
  const nome = useId();
  const dialogoRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialogoRef.current?.open) dialogoRef.current?.showModal();
  }, []);
  const janela = useJanelaComRascunho({
    dialogoRef,
    mudou: () => mudou(dialogoRef.current),
    ocupado: () => noAr.current,
    aoFechar,
  });
  const { fechar, finalizar } = janela;
  return (
    <Dialogo
      ref={dialogoRef}
      aria-labelledby={nome}
      className="projetos-janela"
      acionador={acionador}
      onCancel={(evento) => {
        evento.preventDefault();
        fechar();
      }}
      onClose={finalizar}
    >
      <form
        noValidate
        onSubmit={(evento: FormEvent) => {
          evento.preventDefault();
          aoEnviar(janela.salvo);
        }}
      >
        <DialogoCabecalho>
          <h2 id={nome}>{titulo}</h2>
          <Botao
            variante="texto"
            className="botao-icone dialogo-fechar"
            aria-label="Fechar"
            onClick={fechar}
          >
            <Icone nome="fechar" />
          </Botao>
        </DialogoCabecalho>
        {janela.perguntando && (
          <DialogoCorpo>
            <PerguntaDeDescarte
              continuarRef={janela.continuarRef}
              continuar={janela.continuar}
              descartar={janela.descartar}
            />
          </DialogoCorpo>
        )}
        <DialogoCorpo hidden={janela.perguntando}>{children}</DialogoCorpo>
        <DialogoRodape hidden={janela.perguntando}>{rodape(fechar)}</DialogoRodape>
      </form>
    </Dialogo>
  );
}

function Rodape({
  fechar,
  acao,
  enviando,
}: {
  fechar: () => void;
  acao: "Adicionar" | "Salvar" | "Excluir";
  enviando: boolean;
}) {
  return (
    <>
      <Botao variante="texto" onClick={fechar}>
        Cancelar
      </Botao>
      <Botao
        type="submit"
        variante={acao === "Excluir" ? "perigo" : "principal"}
        carregando={enviando}
      >
        {acao}
      </Botao>
    </>
  );
}

const Falha = ({ texto }: { texto: string | null }) =>
  texto && (
    <p role="alert" className="erro">
      {texto}
    </p>
  );

export function JanelaDoNome({
  projeto,
  acionador,
  aoFechar,
  aoSalvar,
  permiteEstudos = false,
}: {
  /** Nulo: projeto novo. */
  projeto: {
    id: string;
    version: number;
    nome: string;
    descricao: string;
    cena?: CenaDaPasta | null | undefined;
    capa_id: string | null;
  } | null;
  acionador: HTMLElement;
  aoFechar: () => void;
  aoSalvar: (id: string, nome: string, estudos: boolean) => void;
  permiteEstudos?: boolean;
}) {
  const base = useId();
  // O que estava na tela ao abrir: uma releitura por trás não muda o que se compara ao salvar.
  const [atual] = useState(projeto);
  const photo = useLocalPhoto(atual?.id);
  const { ids } = useCliente();
  // Um por janela aberta: salvar de novo depois de uma resposta perdida não cria outro.
  const [novoId] = useState(() => ids.novo());
  const [nome, setNome] = useState(atual?.nome ?? "");
  const [descricao, setDescricao] = useState(atual?.descricao ?? "");
  const anterior = atual?.cena ?? null;
  const [cena, escolher] = useState<CenaDaPasta | null>(anterior);
  const [estudos, setEstudos] = useState(false);
  const [conferido, setConferido] = useState(false);
  const { enviar, enviando, falha, noAr } = useEnvio();
  // Só depois de a janela sair: ela ocupa uma entrada do histórico, e fechar volta uma entrada,
  // o que desfaria o endereço que `aoSalvar` abrisse antes.
  const salvo = useRef<{ id: string; nome: string; estudos: boolean } | null>(null);
  const falta = nome.trim() ? undefined : "Diga o nome do projeto.";

  async function salvar(fechar: () => void) {
    setConferido(true);
    if (falta) return;
    const novo = nome.trim();
    if (atual && novo === atual.nome && descricao === atual.descricao && cena === anterior)
      return fechar();
    const recibo = await enviar(
      atual
        ? {
            command: "editarProjeto",
            entity_id: atual.id,
            observed_version: atual.version,
            changes: {
              ...(cena !== anterior && { cover_scene: { seen: anterior, next: cena } }),
              ...(novo !== atual.nome && { name: { seen: atual.nome, next: novo } }),
              ...(descricao !== atual.descricao && {
                description: { seen: atual.descricao, next: descricao },
              }),
            },
          }
        : {
            command: "criarProjeto",
            entity_id: novoId,
            observed_version: null,
            changes: {
              name: { next: novo },
              description: { next: descricao },
              ...(cena && { cover_scene: { next: cena } }),
            },
          },
    );
    if (!recibo) return;
    salvo.current = { id: atual?.id ?? novoId, nome: novo, estudos };
    fechar();
  }

  return (
    <Moldura
      titulo={atual ? "Editar projeto" : "Novo projeto"}
      mudou={(dialogo) =>
        cena !== anterior ||
        (dialogo?.querySelector<HTMLInputElement>('input[id$="-nome"]')?.value ?? nome) !==
          (atual?.nome ?? "") ||
        (dialogo?.querySelector<HTMLInputElement>('input[id$="-descricao"]')?.value ??
          descricao) !== (atual?.descricao ?? "") ||
        Boolean(
          dialogo?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked ?? estudos,
        )
      }
      acionador={acionador}
      noAr={noAr}
      aoFechar={() => {
        aoFechar();
        if (salvo.current) aoSalvar(salvo.current.id, salvo.current.nome, salvo.current.estudos);
      }}
      aoEnviar={(fechar) => void salvar(fechar)}
      rodape={(fechar) => <Rodape fechar={fechar} acao="Salvar" enviando={enviando} />}
    >
      <Campo
        id={`${base}-nome`}
        rotulo="Nome do projeto"
        value={nome}
        maxLength={LIMITES.nome}
        autoComplete="off"
        erro={conferido ? falta : undefined}
        onChange={(evento) => setNome(evento.currentTarget.value)}
      />
      <Campo
        id={`${base}-descricao`}
        rotulo="Descrição (opcional)"
        value={descricao}
        maxLength={LIMITES.descricao}
        onChange={(evento) => setDescricao(evento.currentTarget.value)}
      />
      {permiteEstudos && !atual && (
        <Selecao
          rotulo="É de estudos"
          superficie="janela"
          checked={estudos}
          onChange={(evento) => setEstudos(evento.currentTarget.checked)}
        />
      )}
      <CapasDaPasta cena={cena} escolher={escolher} temFoto={!!photo || !!atual?.capa_id} />
      <Falha texto={falha} />
    </Moldura>
  );
}

export function JanelaDeExclusao({
  projeto,
  ligadas,
  acionador,
  aoFechar,
  aoExcluir,
}: {
  projeto: { id: string; version: number; nome: string };
  ligadas: number;
  acionador: HTMLElement;
  aoFechar: () => void;
  aoExcluir: (versao: number) => void;
}) {
  const { enviar, enviando, falha, noAr } = useEnvio();
  const local = useProjetosNoMac();
  async function excluir(fechar: () => void) {
    const recibo = await enviar({
      command: "excluirProjeto",
      entity_id: projeto.id,
      observed_version: projeto.version,
      changes: {},
    });
    if (!recibo?.version) return;
    aoExcluir(recibo.version);
    fechar();
  }
  return (
    <Moldura
      titulo="Excluir projeto"
      acionador={acionador}
      noAr={noAr}
      aoFechar={aoFechar}
      aoEnviar={(fechar) => void excluir(fechar)}
      rodape={(fechar) => <Rodape fechar={fechar} acao="Excluir" enviando={enviando} />}
    >
      <p>
        Excluir “{projeto.nome}”?{" "}
        {local ? (
          "As tarefas e notas ficam guardadas. Você pode restaurar o projeto em Excluídas."
        ) : (
          <>{tarefasSemProjeto(ligadas)} Dá para desfazer por 30 dias.</>
        )}
      </p>
      <Falha texto={falha} />
    </Moldura>
  );
}

/** Liga ao projeto uma tarefa em aberto que ainda não está em nenhum. */
export function JanelaDeLigar({
  projeto,
  tarefas,
  acionador,
  aoFechar,
  aoLigar,
}: {
  projeto: string;
  tarefas: readonly TarefaNaTela[];
  acionador: HTMLElement;
  aoFechar: () => void;
  aoLigar: () => void;
}) {
  const base = useId();
  const [escolhida, setEscolhida] = useState("");
  const [conferido, setConferido] = useState(false);
  const { enviar, enviando, falha, noAr } = useEnvio();
  async function ligar(fechar: () => void) {
    setConferido(true);
    const tarefa = tarefas.find(({ id }) => id === escolhida);
    if (!tarefa) return;
    const recibo = await enviar({
      command: "vincularTarefa",
      entity_id: tarefa.id,
      observed_version: tarefa.vinculo,
      changes: { project: { seen: null, next: projeto } },
    });
    aoLigar();
    if (recibo) fechar();
  }
  return (
    <Moldura
      titulo="Adicionar tarefa"
      acionador={acionador}
      noAr={noAr}
      aoFechar={aoFechar}
      aoEnviar={(fechar) => void ligar(fechar)}
      rodape={(fechar) => <Rodape fechar={fechar} acao="Adicionar" enviando={enviando} />}
    >
      {tarefas.length === 0 ? (
        <p>Nenhuma tarefa em aberto está sem projeto. Crie uma em Nova tarefa.</p>
      ) : (
        <CampoEscolha
          id={`${base}-tarefa`}
          rotulo="Tarefa sem projeto"
          value={escolhida}
          erro={conferido && !escolhida ? "Escolha a tarefa." : undefined}
          onChange={(evento) => setEscolhida(evento.currentTarget.value)}
        >
          <option value="">Escolher</option>
          {tarefas.map((tarefa) => (
            <option key={tarefa.id} value={tarefa.id}>
              {tarefa.title}
            </option>
          ))}
        </CampoEscolha>
      )}
      <Falha texto={falha} />
    </Moldura>
  );
}

/** Cria a tarefa em Tarefas e a liga ao projeto: dois comandos, na ordem. */
export function JanelaDeNovaTarefa({
  projeto,
  acionador,
  aoFechar,
  aoCriar,
}: {
  projeto: string;
  acionador: HTMLElement;
  aoFechar: () => void;
  aoCriar: () => void;
}) {
  const base = useId();
  const { ids } = useCliente();
  const [novoId] = useState(() => ids.novo());
  const [titulo, setTitulo] = useState("");
  const [prazo, setPrazo] = useState("");
  const [conferido, setConferido] = useState(false);
  // Criada e ainda fora do projeto: salvar de novo só liga.
  const [criada, setCriada] = useState(false);
  const criadaAgora = useRef(false);
  const { enviar, enviando, falha, noAr } = useEnvio();
  const falta = titulo.trim() ? undefined : "Diga o que precisa ser feito.";

  async function salvar(fechar: () => void) {
    setConferido(true);
    if (falta) return;
    if (!criadaAgora.current) {
      const feita = await enviar({
        command: "criarTarefa",
        entity_id: novoId,
        observed_version: null,
        changes: {
          title: { next: titulo.trim() },
          description: { next: "" },
          due_on: { next: prazo || null },
        },
      });
      if (!feita) return;
      criadaAgora.current = true;
      setCriada(true);
    }
    const ligada = await enviar({
      command: "vincularTarefa",
      entity_id: novoId,
      observed_version: 1,
      changes: { project: { seen: null, next: projeto } },
    });
    aoCriar();
    if (ligada) fechar();
  }

  return (
    <Moldura
      titulo="Nova tarefa"
      mudou={(dialogo) =>
        (dialogo?.querySelector<HTMLInputElement>('input[id$="-titulo"]')?.value ?? titulo) !==
          "" ||
        (dialogo?.querySelector<HTMLInputElement>('input[id$="-prazo"]')?.value ?? prazo) !== ""
      }
      acionador={acionador}
      noAr={noAr}
      aoFechar={aoFechar}
      aoEnviar={(fechar) => void salvar(fechar)}
      rodape={(fechar) => <Rodape fechar={fechar} acao="Salvar" enviando={enviando} />}
    >
      <Campo
        id={`${base}-titulo`}
        rotulo="Tarefa"
        value={titulo}
        maxLength={200}
        autoComplete="off"
        disabled={criada}
        erro={conferido ? falta : undefined}
        onChange={(evento) => setTitulo(evento.currentTarget.value)}
      />
      <Campo
        id={`${base}-prazo`}
        rotulo="Prazo (opcional)"
        type="date"
        value={prazo}
        disabled={criada}
        onChange={(evento) => setPrazo(evento.currentTarget.value)}
      />
      {criada && falha && (
        <p role="alert">A tarefa foi criada em Tarefas, mas ainda não entrou no projeto.</p>
      )}
      <Falha texto={falha} />
    </Moldura>
  );
}
