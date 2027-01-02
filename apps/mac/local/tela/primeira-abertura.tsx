import { lerProduto } from "@app/base/produto";
import { criarOperacao, type PortaDeDados } from "@app/cliente/dados";
import { Botao, Icone } from "@app/ui";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Assinatura } from "../../../web/telas/assinatura.tsx";
import { ids, relogio } from "../pagina/dados.ts";
import { advance, type Choice, type Progress, templates } from "../pagina/modelos.ts";
import { FimDaRestauracao } from "./copia.tsx";
import { JanelaDaChave } from "./copia-chave.tsx";
import { orientar, type PortaDeCopia, useCopia } from "./copia-local.tsx";
import { titulos } from "./menu.tsx";
import "./primeira-abertura.css";

type Ports = { data: PortaDeDados; backup: PortaDeCopia };
type Step = Progress["step"];
const choices: Choice[] = ["work", "school", "home", "solo", "blank"];
const icons = {
  work: "pastas",
  school: "capelo",
  home: "alvo",
  solo: "carteira",
  blank: "mais",
} as const;
const titles = {
  start: "Como quer começar?",
  model: "Escolha um modelo",
  backup: "Cópia de segurança",
};
function Preview({ choice }: { choice: Choice }) {
  if (choice === "blank")
    return (
      <div className="start-blank">
        <strong>Em branco</strong>
        <p>As listas começam vazias. Você organiza o Painel quando quiser.</p>
      </div>
    );
  const model = templates[choice];
  return (
    <dl>
      <div>
        <dt>Projeto</dt>
        <dd>{model.project}</dd>
      </div>
      <div>
        <dt>Tarefas sem data</dt>
        {model.tasks.map((task) => (
          <dd key={task}>{task}</dd>
        ))}
      </div>
      <div>
        <dt>Hábito</dt>
        <dd>
          {model.habit} · {model.days} vezes por semana
        </dd>
      </div>
      <div>
        <dt>Primeiros blocos do Painel</dt>
        <dd>{model.first.map((item) => titulos[item]).join(" · ")}</dd>
      </div>
    </dl>
  );
}

const read = (data: PortaDeDados) => data.consultar("primeiraAbertura") as Promise<Progress>;

export function FirstRun({ data, backup, children }: Ports & { children: ReactNode }) {
  const [progress, setProgress] = useState<Progress>();
  const control = useCopia(progress?.step === "done" ? undefined : backup);
  const [failed, setFailed] = useState(false);
  const [retry, refresh] = useState(0);
  useEffect(() => {
    let current = true;
    void retry;
    read(data).then(
      (state) => {
        if (current) setProgress(state);
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [data, retry]);
  if (failed)
    return (
      <main className="falha-local">
        <div role="alert">
          <h1>Não foi possível abrir os dados deste Mac.</h1>
          <Botao
            onClick={() => {
              setFailed(false);
              refresh((n) => n + 1);
            }}
          >
            Tentar de novo
          </Botao>
        </div>
      </main>
    );
  if (!progress) return <div role="status">Abrindo…</div>;
  if (progress.step === "done") return children;
  return (
    <Setup control={control} data={data} backup={backup} initial={progress} finish={setProgress} />
  );
}

function Setup({
  control,
  data,
  backup,
  initial,
  finish,
}: Ports & {
  control: ReturnType<typeof useCopia>;
  initial: Progress;
  finish: (state: Progress) => void;
}) {
  const [state, update] = useState(initial);
  const [choice, select] = useState(initial.model);
  const [problem, warn] = useState("");
  const [trigger, restore] = useState<{ origin: HTMLElement; sequence: number }>();
  const openings = useRef(0);
  const [saving, mark] = useState(false);
  const pending = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const product = lerProduto();
  const step = state.step === "done" ? "start" : state.step;
  const folder = control.estado?.pasta;
  const locked = saving || control.ocupado;
  const number = step === "start" ? 1 : step === "model" ? 2 : 3;
  useLayoutEffect(() => {
    document.title = titles[step];
    heading.current?.focus({ preventScroll: true });
    heading.current?.closest("main")?.scrollTo(0, 0);
  }, [step]);
  useLayoutEffect(() => {
    window.salvarAntesDeFechar = async () => !pending.current;
    return () => {
      delete window.salvarAntesDeFechar;
    };
  }, []);

  async function move(next: Step, model = state.model) {
    if (pending.current || control.saida) return;
    pending.current = true;
    mark(true);
    warn("");
    control.limpar();
    const request = criarOperacao(advance(data.conta, state, next, model), { ids, relogio });
    let saved: Progress | undefined;
    try {
      const receipt = await data.enviar(request);
      if (receipt.result === "applied" && receipt.version)
        saved = { step: next, model, version: receipt.version };
    } catch {
      // Mesmo sem resposta da ponte, a gravação pode ter sido concluída.
    }
    if (!saved) saved = await read(data).catch(() => undefined);
    pending.current = false;
    mark(false);
    if (saved?.step === "done") {
      finish(saved);
      return;
    }
    if (!saved || saved.version === state.version) {
      select(state.model);
      warn("Não foi possível salvar. Confira o espaço no Mac e tente de novo.");
      return;
    }
    select(saved.model);
    update(saved);
  }
  if (control.saida) return <FimDaRestauracao saida={control.saida} />;
  return (
    <main className="first-run" data-step={step}>
      <section aria-labelledby="start-title">
        <header>
          <Assinatura nome={product.nomeCurto} endereco={product.marca.assinatura} />
          <span>
            Etapa {number} de 3
            <span aria-hidden="true" className="start-progress">
              {[1, 2, 3].map((i) => (
                <i key={i} data-active={i <= number} />
              ))}
            </span>
          </span>
        </header>
        <h1 id="start-title" ref={heading} tabIndex={-1}>
          {titles[step]}
        </h1>
        {step === "start" && (
          <>
            <p>Seus dados ficam neste Mac.</p>
            <div className="start-paths">
              <button
                type="button"
                aria-label="Começar do zero"
                aria-describedby="start-new"
                disabled={saving}
                onClick={() => move("model")}
              >
                <Icone nome="mais" />
                <span>
                  Começar do zero
                  <small id="start-new">Escolha um modelo ou comece em branco.</small>
                </span>
                <Icone nome="avancar" tamanho={17} />
              </button>
              <button
                type="button"
                aria-label="Recuperar uma cópia"
                aria-describedby="start-restore"
                disabled={locked}
                onClick={(e) => restore({ origin: e.currentTarget, sequence: ++openings.current })}
              >
                <Icone nome="protecao" />
                <span>
                  Recuperar uma cópia
                  <small id="start-restore">
                    Tenha o arquivo e a chave de recuperação em mãos.
                  </small>
                </span>
                <Icone nome="avancar" tamanho={17} />
              </button>
            </div>
          </>
        )}
        {step === "model" && (
          <>
            <p>Confira o que será criado. Depois, você pode editar ou excluir cada item.</p>
            <div className="start-options">
              <fieldset aria-label="Modelo inicial">
                {choices.map((key) => (
                  <label key={key}>
                    <Icone nome={icons[key]} tamanho={18} />
                    {key === "blank" ? "Em branco" : templates[key].name}
                    <input
                      type="radio"
                      name="model"
                      value={key}
                      checked={choice === key}
                      onKeyDown={(event) => {
                        const direction = ["ArrowDown", "ArrowRight"].includes(event.key)
                          ? 1
                          : ["ArrowUp", "ArrowLeft"].includes(event.key)
                            ? -1
                            : 0;
                        if (!direction || event.altKey || event.metaKey || event.ctrlKey) return;
                        // O WebKit para nas pontas. Mantenha o foco na opção escolhida ao dar a volta.
                        event.preventDefault();
                        if (pending.current) return;
                        const index =
                          (choices.indexOf(key) + direction + choices.length) % choices.length;
                        const next = event.currentTarget
                          .closest("fieldset")
                          ?.querySelectorAll("input")[index];
                        next?.focus();
                        next?.click();
                      }}
                      onChange={() => {
                        if (pending.current) return;
                        select(key);
                        void move("model", key);
                      }}
                    />
                  </label>
                ))}
              </fieldset>
              <div className="start-preview" aria-live="polite" aria-atomic="true">
                <Preview choice={choice} />
              </div>
            </div>
          </>
        )}
        {step === "backup" && (
          <>
            <p>
              Escolha uma pasta para as cópias diárias. Se preferir, faça isso depois em Ajustes.
            </p>
            <div className="start-folder">
              <Icone nome="pasta" tamanho={20} />
              <div>
                <strong>{folder || "Onde guardar as cópias?"}</strong>
                <small>
                  {folder
                    ? "Guarde a chave de recuperação em outro lugar. Ela fica em Ajustes."
                    : "Sem pasta, o app não faz cópias automáticas."}
                </small>
              </div>
              {control.erro ? (
                <Botao variante="suave" onClick={control.atualizar}>
                  Tentar de novo
                </Botao>
              ) : (
                <Botao
                  variante="suave"
                  disabled={!control.estado || locked}
                  onClick={() => control.executar("pasta")}
                >
                  {folder ? "Trocar pasta" : "Escolher pasta"}
                </Botao>
              )}
            </div>
            {control.problema && <p role="alert">{orientar(control.problema)}</p>}
            <p className="start-summary">
              {state.model === "blank" ? (
                "O app vai abrir em branco."
              ) : (
                <>
                  Ao terminar, o app cria os itens de <strong>{templates[state.model].name}</strong>
                  .
                </>
              )}
              {!folder && " O Painel vai lembrar você de escolher uma pasta."}
            </p>
          </>
        )}
        {problem && <p role="alert">{problem}</p>}
        <footer>
          {step === "start" ? (
            <Botao variante="texto" disabled={saving} onClick={() => move("done")}>
              Pular configuração
            </Botao>
          ) : (
            <>
              <Botao
                variante="texto"
                disabled={locked}
                onClick={() => (step === "backup" ? move("model") : move("start", "blank"))}
              >
                <Icone nome="voltar" tamanho={16} />
                Voltar
              </Botao>
              {step === "model" ? (
                <Botao
                  variante="horizonte"
                  disabled={saving}
                  onClick={() => move("backup", choice)}
                >
                  Continuar
                </Botao>
              ) : (
                <Botao
                  variante="horizonte"
                  disabled={locked || (!control.estado && !control.erro)}
                  onClick={() => move("done")}
                >
                  {folder ? "Concluir" : "Decidir depois"}
                </Botao>
              )}
            </>
          )}
        </footer>
      </section>
      {trigger && (
        <JanelaDaChave
          acao="restaurar"
          key={trigger.sequence}
          origem={trigger.origin}
          controle={control}
          porta={backup}
          fechar={() => restore((active) => (active === trigger ? undefined : active))}
        />
      )}
    </main>
  );
}
