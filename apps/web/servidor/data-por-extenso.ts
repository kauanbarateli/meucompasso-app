/** "3 de abril de 2026 às 14:00", no fuso da conta. */
export const dataPorExtenso = (quando: Date, fuso: string) =>
  new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: fuso,
  }).format(quando);
