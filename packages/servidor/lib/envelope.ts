import type { Id } from "@app/base/identificadores";
import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";
import esquema from "../../../contracts/sync/v1/comando.schema.json" with { type: "json" };

export interface Envelope {
  contract: "sync/v1";
  command: string;
  authorization?: string;
  operation_id: Id;
  entity_id: Id;
  observed_version: number | null;
  after: Id | null;
  changes: Record<string, { seen?: unknown; next: unknown }>;
  created_at: string;
}

const conferir: ValidateFunction = new Ajv2020({ strict: false }).compile(esquema);

/** Nulo para o que não segue o contrato, inclusive quem tenta informar titular ou canal. */
export function lerEnvelope(corpo: unknown): Envelope | null {
  if (!conferir(corpo)) return null;
  return corpo as Envelope;
}
