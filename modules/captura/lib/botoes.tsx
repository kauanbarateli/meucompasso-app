/** Os dois botões do Painel: capturar e abrir as pendentes, com o número só quando houver. */
import { useCliente, useConsulta } from "@app/cliente/interface";
import { Botao, Icone, useCliqueAntesDaCarga } from "@app/ui";
import { useRef } from "react";
import { respostaContagem } from "../contrato.ts";
import { useCaptura } from "./provedor.tsx";

export function BotaoCapturar() {
  const captura = useCaptura();
  const botao = useRef<HTMLButtonElement>(null);
  const antesDaCarga = useCliqueAntesDaCarga(botao, "capturar");
  if (!captura) return null;
  return (
    <Botao
      ref={botao}
      {...antesDaCarga}
      className="captura-botao"
      aria-keyshortcuts="Alt+Shift+C"
      onClick={(evento) => captura.abrir({ tipo: "nova" }, evento.currentTarget)}
    >
      <Icone nome="mais" /> Capturar
    </Botao>
  );
}

export function AtalhoDePendentes() {
  const { navegacao } = useCliente();
  const { dados, erro } = useConsulta("contagemDeCapturas", {
    mudaComDia: false,
    validar: (valor) => respostaContagem.parse(valor),
  });
  const botao = useRef<HTMLButtonElement>(null);
  const antesDaCarga = useCliqueAntesDaCarga(botao, "pendentes");
  // Sem leitura, o botão continua: a tela de pendentes explica o que houve.
  const total = erro ? 0 : (dados?.pendentes ?? 0);
  return (
    <Botao
      ref={botao}
      {...antesDaCarga}
      variante="contorno"
      onClick={() => navegacao.irPara("/capturas")}
    >
      Pendentes{" "}
      {total > 0 && (
        <span className="captura-contagem">
          {total > 99 ? "99+" : total}
          <span className="leitor">{total === 1 ? " captura" : " capturas"}</span>
        </span>
      )}
    </Botao>
  );
}
