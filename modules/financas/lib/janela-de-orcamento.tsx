/** Os limites de um mês, um por categoria. Campo vazio: sem limite. Salvar grava o mês inteiro. */
import { formatarCentavos } from "@app/base/dinheiro";
import { useCliente } from "@app/cliente/interface";
import { Botao, Campo } from "@app/ui";
import { useId, useState } from "react";
import type { MesDoOrcamento } from "../contrato.ts";
import { CATEGORIAS, type Categoria, lerValor, somarMeses } from "../dominio.ts";
import { useEnvio } from "./envio.ts";
import type { Desfazivel } from "./janela.tsx";
import { Moldura } from "./moldura.tsx";
import { nomeDoMes } from "./textos.ts";
import { nomeDaCategoria } from "./textos-de-gastos.ts";

export function JanelaDeLimites({
  mes,
  orcamento,
  copiar,
  coberto,
  acionador,
  aoFechar,
  aoMudar,
}: {
  mes: string;
  orcamento: MesDoOrcamento;
  /** Os campos partem do mês anterior, para conferir antes de salvar. */
  copiar: boolean;
  coberto: boolean;
  acionador: HTMLElement;
  aoFechar: () => void;
  aoMudar: (desfazivel: Desfazivel) => void;
}) {
  const base = useId();
  const { ids } = useCliente();
  const { enviar, enviando, falha, noAr } = useEnvio();
  // Um por janela aberta: salvar de novo depois de uma resposta perdida não cria outro.
  const [novoId] = useState(() => ids.novo());
  const { registro, limites } = orcamento;
  const partida = copiar ? orcamento.anterior : limites;
  const [campos, setCampos] = useState<Partial<Record<Categoria, string>>>(() =>
    Object.fromEntries(
      CATEGORIAS.flatMap((categoria) => {
        const valor = partida[categoria];
        return valor ? [[categoria, formatarCentavos(valor)]] : [];
      }),
    ),
  );
  const [conferido, setConferido] = useState(false);
  const lidos = CATEGORIAS.map((categoria) => {
    const texto = (campos[categoria] ?? "").trim();
    const valor = texto ? lerValor(texto) : null;
    return { categoria, valor, errado: texto !== "" && valor === null };
  });
  const troca = copiar && Object.keys(limites).length > 0;
  const doMes = nomeDoMes(mes);
  const doAnterior = nomeDoMes(somarMeses(mes, -1));

  async function salvar(fechar: () => void) {
    setConferido(true);
    if (lidos.some(({ errado }) => errado)) return;
    const novos = Object.fromEntries(
      lidos.flatMap(({ categoria, valor }) => (valor === null ? [] : [[categoria, valor]])),
    ) as MesDoOrcamento["limites"];
    if (CATEGORIAS.every((categoria) => novos[categoria] === limites[categoria]))
      return fecharSemMudanca();
    const id = registro?.id ?? novoId;
    const aplicou = await enviar(
      registro
        ? {
            command: "editarOrcamento",
            entity_id: id,
            observed_version: registro.version,
            changes: { limits: { seen: limites, next: novos } },
          }
        : {
            command: "criarOrcamento",
            entity_id: id,
            observed_version: null,
            changes: { month: { next: mes }, limits: { next: novos } },
          },
    );
    if (!aplicou) return;
    // Desfazer devolve o orçamento anterior do mês.
    aoMudar({
      texto: `Limites de ${doMes} salvos.`,
      comando: {
        command: "editarOrcamento",
        entity_id: id,
        observed_version: (registro?.version ?? 0) + 1,
        changes: { limits: { seen: novos, next: limites } },
      },
    });
    fechar();
  }

  let fecharDaMoldura = () => {};
  let fecharSemMudanca = () => {};
  return (
    <Moldura
      coberto={coberto}
      titulo={copiar ? `Copiar limites de ${doAnterior}` : `Limites de ${doMes}`}
      acionador={acionador}
      noAr={noAr}
      aoFechar={aoFechar}
      aoEnviar={() => void salvar(fecharDaMoldura)}
      rodape={(fechar, salvo) => {
        fecharDaMoldura = salvo;
        fecharSemMudanca = fechar;
        return (
          <>
            <Botao variante="texto" onClick={fechar}>
              Cancelar
            </Botao>
            <Botao type="submit" variante="principal" carregando={enviando}>
              {troca ? "Trocar limites" : "Salvar limites"}
            </Botao>
          </>
        );
      }}
    >
      <div className="financas-campos">
        <p>
          {troca
            ? `Este mês já tem limites. Salvar troca pelos valores abaixo.`
            : copiar
              ? `Confira os valores antes de salvar em ${doMes}.`
              : "Deixe vazio o que não tiver limite."}
        </p>
        {lidos.map(({ categoria, errado }) => (
          <Campo
            key={categoria}
            id={`${base}-${categoria}`}
            rotulo={`Limite de ${nomeDaCategoria(categoria)} em R$`}
            inputMode="decimal"
            autoComplete="off"
            value={campos[categoria] ?? ""}
            erro={
              conferido && errado ? "Digite um valor maior que zero, ou deixe vazio." : undefined
            }
            onChange={(evento) => {
              const texto = evento.currentTarget.value;
              setCampos((antes) => ({ ...antes, [categoria]: texto }));
            }}
          />
        ))}
        {falha && (
          <p role="alert" className="erro">
            {falha}
          </p>
        )}
      </div>
    </Moldura>
  );
}
