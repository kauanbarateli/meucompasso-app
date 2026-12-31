// Somente o processo do serviço de ensaio recebe este módulo, pela configuração de capturas.
if (process.env.CAPTURAS === "1") {
  const DataOriginal = Date;
  const instante = DataOriginal.parse("2026-03-18T15:00:00Z");
  const DataSintetica = function (...argumentos) {
    if (!new.target) return new DataOriginal(instante).toString();
    return Reflect.construct(
      DataOriginal,
      argumentos.length ? argumentos : [instante],
      new.target === DataSintetica ? DataOriginal : new.target,
    );
  };
  Object.setPrototypeOf(DataSintetica, DataOriginal);
  DataSintetica.prototype = DataOriginal.prototype;
  DataSintetica.now = () => instante;
  globalThis.Date = DataSintetica;
}
