declare const externo: object;
export const cor = <div style={{ color: "red" }} />;
export const externoInteiro = <div style={externo} />;
export const espalhado = <div style={{ ...externo }} />;
export const mesmoComToken = <div style={{ color: "var(--mc-texto-principal)" }} />;
export const primitivo = <div style={{ "--cor-local": "var(--mc-cor-ffffff)" }} />;
