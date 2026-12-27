/** O arquivo fica só na memória desta janela e viaja no corpo da leitura ao serviço. */
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { Botao, Campo, CampoEscolha } from "@app/ui";
import { useEffect, useId, useRef, useState } from "react";
import {
  type ContaBancariaLida,
  type PreviaDeExtrato,
  respostaDaPreviaDeExtrato,
} from "../contrato.ts";
import { Moldura } from "./moldura.tsx";
import { Coberto, Quantia } from "./quantia.tsx";

const ERROS = {
  coluna_ausente: "Falta uma coluna escolhida.",
  data_invalida: "Confira a data.",
  descricao_invalida: "Confira a descrição.",
  valor_invalido: "Confira o valor.",
} as const;

export function JanelaDeExtrato({
  contas,
  oculto,
  acionador,
  aoFechar,
}: {
  contas: readonly ContaBancariaLida[];
  oculto: boolean;
  acionador: HTMLElement;
  aoFechar: () => void;
}) {
  const { dados } = useCliente();
  const base = useId();
  const noAr = useRef(false);
  const tituloDaPrevia = useRef<HTMLHeadingElement>(null);
  const sequencia = useRef(0);
  const [conta, setConta] = useState(contas[0]?.id ?? "");
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [formato, setFormato] = useState<"csv" | "ofx">("csv");
  const [data, setData] = useState<"dia_mes_ano" | "mes_dia_ano" | "ano_mes_dia">("dia_mes_ano");
  const [decimal, setDecimal] = useState<"," | ".">(",");
  const [sinal, setSinal] = useState<"entrada" | "saida">("entrada");
  const [cabecalho, setCabecalho] = useState(true);
  const [dia, setDia] = useState("1");
  const [descricao, setDescricao] = useState("2");
  const [valor, setValor] = useState("3");
  const [previa, setPrevia] = useState<PreviaDeExtrato | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const invalidar = () => {
    sequencia.current++;
    setPrevia(null);
    setErro(null);
  };
  useEffect(
    () => () => {
      sequencia.current++;
    },
    [],
  );
  useEffect(() => {
    if (previa && !oculto) tituloDaPrevia.current?.focus();
  }, [previa, oculto]);
  useEffect(() => {
    if (oculto) {
      sequencia.current++;
      setPrevia(null);
    }
  }, [oculto]);

  async function conferir() {
    invalidar();
    if (oculto) return setErro("Mostre os valores para conferir o extrato.");
    if (!conta || !arquivo) return setErro("Escolha a conta bancária e o arquivo.");
    if (arquivo.size > 2_000_000) return setErro("O arquivo pode ter até 2 MB.");
    if (!dados.consultarComCorpo)
      return setErro("A prévia precisa de conexão nesta versão do aplicativo.");
    const colunas = [dia, descricao, valor].map((item) => Number(item) - 1);
    if (
      formato === "csv" &&
      (colunas.some((item) => !Number.isInteger(item) || item < 0 || item > 999) ||
        new Set(colunas).size !== 3)
    )
      return setErro("Escolha três colunas diferentes.");
    const pedido = ++sequencia.current;
    noAr.current = true;
    setCarregando(true);
    try {
      const conteudo = await new Promise<string>((resolve, reject) => {
        const leitor = new FileReader();
        leitor.onerror = () => reject(new Error("Não foi possível ler o arquivo."));
        leitor.onload = () => {
          const texto = typeof leitor.result === "string" ? leitor.result : "";
          const virgula = texto.indexOf(",");
          if (virgula < 0) reject(new Error("Não foi possível ler o arquivo."));
          else resolve(texto.slice(virgula + 1));
        };
        leitor.readAsDataURL(arquivo);
      });
      const resposta = await dados.consultarComCorpo("extratos/previa", {
        account_id: conta,
        content: conteudo,
        format: formato,
        ...(formato === "csv" && {
          mapping: {
            colunas: { dia: colunas[0], descricao: colunas[1], valor: colunas[2] },
            data,
            decimal,
            sinalPositivo: sinal,
            primeiraLinha: cabecalho ? "cabecalho" : "dados",
          },
        }),
      });
      if (pedido === sequencia.current) {
        setPrevia(respostaDaPreviaDeExtrato.parse(resposta));
        setArquivo(null);
      }
    } catch (falha) {
      if (pedido === sequencia.current) {
        const codigo = falha instanceof FalhaDeDados ? falha.codigo : "invalido";
        setErro(
          codigo === "moeda_ofx_invalida"
            ? "O extrato precisa estar em real brasileiro (BRL)."
            : codigo === "sem_permissao" || codigo === "nao_encontrado"
              ? "Este acesso não permite conferir o extrato desta conta."
              : codigo === "sem_resposta" || codigo === "sem_internet"
                ? "Sem conexão para conferir. Tente novamente quando voltar."
                : "Não foi possível conferir o arquivo. Confira o formato e tente novamente.",
        );
      }
    } finally {
      noAr.current = false;
      setCarregando(false);
    }
  }

  return (
    <Moldura
      titulo="Importar extrato"
      acionador={acionador}
      noAr={noAr}
      aoFechar={aoFechar}
      aoEnviar={() => void conferir()}
      rodape={(fechar) => (
        <>
          <Botao variante="texto" onClick={fechar}>
            Cancelar
          </Botao>
          <Botao
            type="button"
            variante="principal"
            disabled
            aria-describedby={`${base}-indisponivel`}
          >
            Confirmar importação
          </Botao>
        </>
      )}
    >
      <div className="financas-campos">
        <p>Escolha o arquivo e confira os lançamentos antes de importar.</p>
        {!previa &&
          (contas.length === 0 ? (
            <p>Adicione uma conta bancária para conferir um extrato.</p>
          ) : (
            <>
              <CampoEscolha
                id={`${base}-conta`}
                rotulo="Conta bancária"
                value={conta}
                onChange={(e) => {
                  setConta(e.target.value);
                  invalidar();
                }}
              >
                {contas.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.nome}
                  </option>
                ))}
              </CampoEscolha>
              <Campo
                id={`${base}-arquivo`}
                rotulo="Arquivo do extrato"
                type="file"
                accept=".csv,.ofx,text/csv,application/x-ofx"
                onChange={(e) => {
                  const escolhido = e.currentTarget.files?.[0] ?? null;
                  setArquivo(escolhido);
                  if (escolhido?.name.toLowerCase().endsWith(".ofx")) setFormato("ofx");
                  else setFormato("csv");
                  invalidar();
                }}
              />
              <CampoEscolha
                id={`${base}-formato`}
                rotulo="Formato do arquivo"
                value={formato}
                onChange={(e) => {
                  setFormato(e.target.value as "csv" | "ofx");
                  invalidar();
                }}
              >
                <option value="csv">CSV</option>
                <option value="ofx">OFX</option>
              </CampoEscolha>
              {formato === "csv" && (
                <fieldset className="financas-extrato-colunas">
                  <legend>Como ler as colunas</legend>
                  <Campo
                    id={`${base}-dia`}
                    rotulo="Coluna da data"
                    type="number"
                    min="1"
                    max="1000"
                    value={dia}
                    onChange={(e) => {
                      setDia(e.target.value);
                      invalidar();
                    }}
                  />
                  <Campo
                    id={`${base}-descricao`}
                    rotulo="Coluna da descrição"
                    type="number"
                    min="1"
                    max="1000"
                    value={descricao}
                    onChange={(e) => {
                      setDescricao(e.target.value);
                      invalidar();
                    }}
                  />
                  <Campo
                    id={`${base}-valor`}
                    rotulo="Coluna do valor"
                    type="number"
                    min="1"
                    max="1000"
                    value={valor}
                    onChange={(e) => {
                      setValor(e.target.value);
                      invalidar();
                    }}
                  />
                  <CampoEscolha
                    id={`${base}-data`}
                    rotulo="Formato da data"
                    value={data}
                    onChange={(e) => {
                      setData(e.target.value as typeof data);
                      invalidar();
                    }}
                  >
                    <option value="dia_mes_ano">Dia/mês/ano</option>
                    <option value="mes_dia_ano">Mês/dia/ano</option>
                    <option value="ano_mes_dia">Ano/mês/dia</option>
                  </CampoEscolha>
                  <CampoEscolha
                    id={`${base}-decimal`}
                    rotulo="Separador decimal"
                    value={decimal}
                    onChange={(e) => {
                      setDecimal(e.target.value as typeof decimal);
                      invalidar();
                    }}
                  >
                    <option value=",">Vírgula</option>
                    <option value=".">Ponto</option>
                  </CampoEscolha>
                  <CampoEscolha
                    id={`${base}-sinal`}
                    rotulo="Valor positivo representa"
                    value={sinal}
                    onChange={(e) => {
                      setSinal(e.target.value as typeof sinal);
                      invalidar();
                    }}
                  >
                    <option value="entrada">Entrada</option>
                    <option value="saida">Saída</option>
                  </CampoEscolha>
                  <label>
                    <input
                      id={`${base}-cabecalho`}
                      type="checkbox"
                      checked={cabecalho}
                      onChange={(e) => {
                        setCabecalho(e.target.checked);
                        invalidar();
                      }}
                    />{" "}
                    A primeira linha tem nomes de colunas
                  </label>
                </fieldset>
              )}
              <Botao
                type="button"
                variante="suave"
                disabled={carregando || oculto}
                onClick={() => void conferir()}
              >
                {carregando ? "Conferindo…" : "Ver prévia"}
              </Botao>
            </>
          ))}
        {erro && <p role="alert">{erro}</p>}
        {oculto ? (
          <Coberto />
        ) : previa?.oculto ? (
          <Coberto />
        ) : previa ? (
          <section aria-label="Prévia do extrato">
            <h3 ref={tituloDaPrevia} tabIndex={-1}>
              Prévia de {previa.linhas.length}{" "}
              {previa.linhas.length === 1 ? "lançamento" : "lançamentos"}
            </h3>
            {previa.identidadeConta === "divergente" && (
              <p role="alert">
                O banco, a agência ou a conta do OFX não corresponde à identidade antes confirmada
                para esta conta bancária. Confira o arquivo antes de continuar.
              </p>
            )}
            {previa.identidadeConta === "nao_confirmada" && (
              <p>
                A identidade deste OFX ainda não foi confirmada. Ela só poderá ser guardada quando a
                confirmação da importação estiver disponível.
              </p>
            )}
            {previa.linhas.length === 0 ? (
              <p>O arquivo não tem lançamentos.</p>
            ) : (
              <ul className="financas-linhas">
                {previa.linhas.map((linha) => (
                  <li key={linha.linha} className="financas-extrato-item">
                    {"erro" in linha ? (
                      <span>
                        Linha {linha.linha}: {ERROS[linha.erro]}
                      </span>
                    ) : (
                      <>
                        <span>
                          <strong>{linha.descricao}</strong>
                          <br />
                          {linha.dia.split("-").reverse().join("/")} ·{" "}
                          {linha.situacao === "conhecida"
                            ? "Já importada"
                            : linha.situacao === "possivel_vinculo"
                              ? "Possível vínculo para conferir"
                              : "Novo lançamento"}
                        </span>
                        <span>
                          <Quantia valor={linha.centavos} sinal />
                        </span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}
        <p id={`${base}-indisponivel`}>Confirmar importação está indisponível no momento.</p>
      </div>
    </Moldura>
  );
}
