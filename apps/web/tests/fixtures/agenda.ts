export const definicaoAgendaSintetica = {
  title: "Compromisso sintético",
  location: "",
  description: "",
  category: "work",
  schedule: {
    date: "2027-03-07",
    time: "09:00",
    time_zone: "America/New_York",
    duration_minutes: 60,
  },
  recurrence: { frequency: "weekly", weekdays: [0, 3], until: null },
  exceptions: [],
};

export function camposParaCriarEvento({
  title,
  location = "",
  description = "",
  category,
  schedule,
  recurrence,
}: {
  title: string;
  location?: string;
  description?: string;
  category: string;
  schedule: unknown;
  recurrence: unknown;
}) {
  return {
    title: { next: title },
    location: { next: location },
    description: { next: description },
    category: { next: category },
    quando: { next: { schedule, recurrence } },
  };
}
