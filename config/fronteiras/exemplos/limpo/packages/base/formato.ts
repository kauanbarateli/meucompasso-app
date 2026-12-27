const OPCOES = { timeZone: "UTC", hour: "2-digit" } as const;

export const hora = new Intl.DateTimeFormat("pt-BR", OPCOES);
export const comExtras = (extras: object) => new Intl.DateTimeFormat("pt-BR", { ...extras });
export const reais = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
