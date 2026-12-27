"use client";

/** Na prévia de troca de fuso, os prazos com hora: o relógio deles não muda. */
import { PreviaDosAvisos } from "@app/avisos/interface";
import { useConsulta } from "@app/cliente/interface";

interface Lidas {
  tarefas: { id: string; title: string; status: string; due_time?: string | null }[];
}

export function PrazosNaPrevia() {
  const { dados } = useConsulta<Lidas>("listaDeTarefas");
  const comHora = (dados?.tarefas ?? [])
    .filter(({ due_time, status }) => due_time && status !== "done" && status !== "cancelled")
    .slice(0, 5);
  if (!comHora.length) return null;
  return (
    <ul aria-label="Prazos com hora, que não mudam">
      {comHora.map(({ id, title, due_time }) => (
        <li key={id}>
          {title}: continua às {due_time}
        </li>
      ))}
    </ul>
  );
}

/** O que a troca de fuso mostra: os prazos, que não mudam, e os avisos, que mudam de hora. */
export function PreviaNaTroca(troca: { novo: string; atual: string }) {
  return (
    <>
      <PrazosNaPrevia />
      <PreviaDosAvisos {...troca} />
    </>
  );
}
