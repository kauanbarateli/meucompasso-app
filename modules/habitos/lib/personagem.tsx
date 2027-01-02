import { type Comando, criarOperacao, FalhaDeDados, FalhaGuardadaNaFila } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import {
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Grupo,
  Icone,
  Radio,
  Selecao,
} from "@app/ui";
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import { respostaPersonagem } from "../contrato.ts";
import {
  type AparenciaDoPersonagem,
  CAMISETAS,
  CORES_DE_CABELO,
  CORTES,
  OCULOS,
  TONS,
} from "../dominio.ts";
import { amostra, cabelos, camisetas, Personagem, peles } from "./ilustracoes.tsx";

const validar = (dado: unknown) => respostaPersonagem.parse(dado);
export const usePersonagem = () =>
  useConsulta("personagemDeHabitos", { validar, mudaComDia: false });
type Visual = ReturnType<typeof validar>;

export function JanelaDaRotina({
  titulo,
  acionador,
  fechar,
  children,
  rodape,
  ocupada = false,
  janela,
}: {
  titulo: string;
  acionador: HTMLElement;
  fechar: () => void;
  children: ReactNode;
  rodape?: ReactNode;
  ocupada?: boolean;
  janela?: RefObject<HTMLDialogElement | null>;
}) {
  const interna = useRef<HTMLDialogElement>(null);
  const ref = janela ?? interna;
  const id = useId();
  useEffect(() => {
    ref.current?.showModal();
  }, [ref]);
  return (
    <Dialogo
      aria-labelledby={id}
      ref={ref}
      acionador={acionador}
      className="habito-janela habito-consulta"
      onCancel={(evento) => {
        if (ocupada) evento.preventDefault();
      }}
      onClose={fechar}
    >
      <DialogoCabecalho>
        <h2 id={id}>{titulo}</h2>
        <Botao
          variante="texto"
          className="botao-icone dialogo-fechar"
          aria-label="Fechar"
          disabled={ocupada}
          onClick={() => ref.current?.close()}
        >
          <Icone nome="fechar" />
        </Botao>
      </DialogoCabecalho>
      <DialogoCorpo>{children}</DialogoCorpo>
      {rodape && <DialogoRodape>{rodape}</DialogoRodape>}
    </Dialogo>
  );
}

const nomes = {
  ondas: "Ondas",
  cachos: "Cachos",
  curto: "Curto",
  longo: "Longo",
  sem: "Sem",
  redondos: "Redondos",
  retos: "Retos",
  tom_1: "Papel",
  tom_2: "Pêssego",
  tom_3: "Caramelo",
  tom_4: "Cacau",
  preto: "Preto",
  castanho: "Castanho",
  ruivo: "Ruivo",
  prata: "Prata",
  preta: "Preto",
  anil: "Anil",
  terracota: "Terracota",
  verde: "Verde",
};
const cores: Partial<Record<keyof typeof nomes, string>> = { ...cabelos, ...camisetas, ...peles };
const opcoes = [
  ["haircut", "Cabelo", CORTES],
  ["glasses", "Óculos", OCULOS],
  ["tone", "Pele", TONS],
  ["hair_color", "Cor do cabelo", CORES_DE_CABELO],
  ["shirt", "Camiseta", CAMISETAS],
] as const;
const campos: (keyof AparenciaDoPersonagem)[] = ["visible", ...opcoes.map(([campo]) => campo)];

export function Vestuario({
  semConta,
  inicial,
  consulta,
  acionador,
  fechar,
}: {
  semConta?: boolean;
  inicial: Visual;
  consulta: ReturnType<typeof usePersonagem>;
  acionador: HTMLElement;
  fechar: () => void;
}) {
  const { dados: porta, ids, relogio } = useCliente();
  const [lido, definirLido] = useState(inicial);
  const [visual, mudar] = useState(inicial);
  const [enviando, enviar] = useState(false);
  const [erro, avisar] = useState("");
  const janela = useRef<HTMLDialogElement>(null);
  const emCurso = useRef(false);
  async function salvar() {
    if (emCurso.current) return;
    const changes: Comando["changes"] = {};
    for (const campo of campos)
      if (lido[campo] !== visual[campo])
        changes[campo] = { seen: lido[campo], next: visual[campo] };
    if (!Object.keys(changes).length) {
      janela.current?.close();
      return;
    }
    emCurso.current = true;
    enviar(true);
    avisar("");
    try {
      const operacao = criarOperacao(
        {
          command: "mudarPersonagemDeHabitos",
          entity_id: lido.id,
          observed_version: lido.version,
          changes,
        },
        { ids, relogio },
      );
      const recibo = await porta.enviar(operacao);
      if (recibo.result === "conflict") {
        const novo = validar(await porta.consultar("personagemDeHabitos"));
        consulta.alterar(() => novo);
        definirLido(novo);
        mudar(novo);
        avisar(
          semConta
            ? "O visual mudou. Confira as opções antes de salvar."
            : "O visual mudou em outro aparelho. Confira as opções atualizadas antes de salvar.",
        );
        return;
      }
      if (recibo.result !== "applied") {
        avisar(recibo.message ?? "Não foi possível salvar o visual.");
        return;
      }
      consulta.alterar(() => ({ ...visual, version: recibo.version ?? lido.version }));
      void consulta.revalidar();
      janela.current?.close();
    } catch (causa) {
      // A ponte do Mac transmite o código da fila, sem a subclasse do motor.
      if (
        causa instanceof FalhaGuardadaNaFila ||
        (causa instanceof FalhaDeDados && causa.codigo === "guardado_na_fila")
      ) {
        consulta.alterar(() => visual);
        janela.current?.close();
      } else avisar("Não foi possível confirmar o visual. Tente de novo.");
    } finally {
      emCurso.current = false;
      enviar(false);
    }
  }
  return (
    <JanelaDaRotina
      titulo="Seu personagem"
      janela={janela}
      acionador={acionador}
      fechar={fechar}
      ocupada={enviando}
      rodape={
        <>
          <Botao variante="contorno" disabled={enviando} onClick={() => janela.current?.close()}>
            Cancelar
          </Botao>
          <Botao variante="horizonte" carregando={enviando} onClick={() => void salvar()}>
            Salvar visual
          </Botao>
        </>
      }
    >
      <div className="habito-provador">
        <Personagem visual={visual} nivel={1} />
      </div>
      <div className="habito-visibilidade">
        <Selecao
          rotulo="Mostrar personagem e postais"
          superficie="janela"
          checked={visual.visible}
          disabled={enviando}
          onChange={(e) => mudar({ ...visual, visible: e.currentTarget.checked })}
        />
      </div>
      {opcoes.map(([campo, titulo, valores]) => (
        <Grupo key={campo} disabled={enviando} className="habito-paleta">
          <legend>{titulo}</legend>
          {valores.map((valor) => {
            const cor = cores[valor];
            const escolhido = visual[campo] === valor;
            return (
              <Radio
                key={valor}
                superficie="janela"
                name={campo}
                value={valor}
                checked={escolhido}
                onChange={() => mudar({ ...visual, [campo]: valor })}
                rotulo={
                  <>
                    {cor && <img src={amostra(cor)} width={16} height={16} alt="" />}
                    {nomes[valor]}
                    {escolhido && <Icone nome="marcado" tamanho={14} />}
                  </>
                }
              />
            );
          })}
        </Grupo>
      ))}
      {erro && (
        <p role="alert" className="erro">
          {erro}
        </p>
      )}
    </JanelaDaRotina>
  );
}
