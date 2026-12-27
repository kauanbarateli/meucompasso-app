/** Conta bancária: nome, tipo e saldo inicial. */
import { formatarCentavos } from "@app/base/dinheiro";
import { useCliente } from "@app/cliente/interface";
import { Botao, Campo, CampoEscolha } from "@app/ui";
import { useId, useState } from "react";
import type { ContaBancariaLida } from "../contrato.ts";
import {
  lerSaldo,
  ROTULOS_DOS_TIPOS_DE_CONTA,
  TIPOS_DE_CONTA,
  type TipoDeConta,
} from "../dominio.ts";
import { useEnvio } from "./envio.ts";
import { Moldura } from "./moldura.tsx";

export function JanelaDeBanco({
  conta: atual,
  acionador,
  aoFechar,
  aoMudar,
}: {
  /** Nula: conta nova. */
  conta: ContaBancariaLida | null;
  acionador: HTMLElement;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const base = useId();
  // O que estava na tela ao abrir: uma releitura por trás não muda o que se compara ao salvar.
  const [conta] = useState(atual);
  const { ids } = useCliente();
  const { enviar, enviando, falha, noAr } = useEnvio();
  // Um por janela aberta: salvar de novo depois de uma resposta perdida não cria outro.
  const [novoId] = useState(() => ids.novo());
  const [nome, setNome] = useState(conta?.nome ?? "");
  const [tipo, setTipo] = useState<TipoDeConta>(conta?.tipo ?? "corrente");
  // Com os valores ocultos, o saldo inicial não veio, e não se muda.
  const escondido = conta !== null && conta.saldoInicial === null;
  const [saldo, setSaldo] = useState(() => {
    const inicial = conta?.saldoInicial;
    return inicial === undefined || inicial === null ? "" : formatarCentavos(inicial);
  });
  const [conferido, setConferido] = useState(false);
  const centavos = lerSaldo(saldo);
  const faltas = {
    nome: nome.trim() ? undefined : "Diga o nome da conta.",
    saldo:
      escondido || centavos !== null ? undefined : "Digite o saldo de hoje, que pode ser zero.",
  };

  async function salvar(fechar: () => void) {
    setConferido(true);
    if (faltas.nome || faltas.saldo) return;
    const novo = { name: nome.trim(), kind: tipo, ...(!escondido && { initial_cents: centavos }) };
    let comando: Parameters<typeof enviar>[0];
    if (!conta) {
      comando = {
        command: "criarContaBancaria",
        entity_id: novoId,
        observed_version: null,
        changes: Object.fromEntries(Object.entries(novo).map(([campo, next]) => [campo, { next }])),
      };
    } else {
      const antes: Record<string, unknown> = {
        name: conta.nome,
        kind: conta.tipo,
        initial_cents: conta.saldoInicial,
      };
      const changes = Object.fromEntries(
        Object.entries(novo)
          .filter(([campo, next]) => antes[campo] !== next)
          .map(([campo, next]) => [campo, { seen: antes[campo], next }]),
      );
      if (!Object.keys(changes).length) return fecharSemMudanca();
      comando = {
        command: "editarContaBancaria",
        entity_id: conta.id,
        observed_version: conta.version,
        changes,
      };
    }
    if (!(await enviar(comando))) return;
    aoMudar();
    fechar();
  }

  let fecharDaMoldura = () => {};
  let fecharSemMudanca = () => {};
  return (
    <Moldura
      titulo={conta ? "Editar conta bancária" : "Adicionar conta bancária"}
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
              Salvar
            </Botao>
          </>
        );
      }}
    >
      <div className="financas-campos">
        <Campo
          id={`${base}-nome`}
          rotulo="Nome da conta bancária"
          maxLength={60}
          autoComplete="off"
          value={nome}
          erro={conferido ? faltas.nome : undefined}
          onChange={(evento) => setNome(evento.currentTarget.value)}
        />
        <CampoEscolha
          id={`${base}-tipo`}
          rotulo="Tipo"
          value={tipo}
          onChange={(evento) => setTipo(evento.currentTarget.value as TipoDeConta)}
        >
          {TIPOS_DE_CONTA.map((opcao) => (
            <option key={opcao} value={opcao}>
              {ROTULOS_DOS_TIPOS_DE_CONTA[opcao]}
            </option>
          ))}
        </CampoEscolha>
        {escondido ? (
          <p>Mostre os valores para mudar o saldo inicial.</p>
        ) : (
          <Campo
            id={`${base}-saldo`}
            rotulo="Saldo inicial em R$"
            inputMode="decimal"
            autoComplete="off"
            value={saldo}
            erro={conferido ? faltas.saldo : undefined}
            onChange={(evento) => setSaldo(evento.currentTarget.value)}
          />
        )}
        {falha && (
          <p role="alert" className="erro">
            {falha}
          </p>
        )}
      </div>
    </Moldura>
  );
}
