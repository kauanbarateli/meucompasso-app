// Sonda: o serviço de ensaio anda a partir de 2026-12-31T15:00:00Z. Parado, o login não completa.
const DataOriginal = Date;
const desvio = DataOriginal.parse("2026-12-31T15:00:00Z") - DataOriginal.now();
const agora = () => DataOriginal.now() + desvio;
const DataSintetica = function (...argumentos) {
  if (!new.target) return new DataOriginal(agora()).toString();
  return Reflect.construct(
    DataOriginal,
    argumentos.length ? argumentos : [agora()],
    new.target === DataSintetica ? DataOriginal : new.target,
  );
};
Object.setPrototypeOf(DataSintetica, DataOriginal);
DataSintetica.prototype = DataOriginal.prototype;
DataSintetica.now = agora;
globalThis.Date = DataSintetica;
