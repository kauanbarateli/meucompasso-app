#if PROVA_LOCAL
import WebKit

@MainActor
enum BackupWindowProof {
    static func run(_ mode: String, in view: WKWebView) async throws {
        // O código da chave fica na página. Só o número do passo volta ao teste.
        let result = try await view.callAsyncJavaScript(#"""
        let step = 1;
        try {
          const one = selector => document.querySelector(selector);
          async function wait(test) {
            for (let n = 0; n < 400; ++n) {
              const value = test();
              if (value) return value;
              await new Promise(resolve => setTimeout(resolve, 25));
            }
            throw Error();
          }
          const click = async name => (await wait(() =>
            [...(one("dialog[open]") || document).querySelectorAll("button")].find(b =>
              !b.disabled && b.getAttribute("aria-disabled") !== "true" &&
              b.getClientRects().length && b.textContent.trim() === name))).click();
          const post = (type, action, fields = {}) => window.webkit.messageHandlers.ponte.postMessage({
            contract: "ponte-mac/v1", type, action, ...fields
          });
          (await wait(() => one('a[href="#ajustes"]'))).click();
          step = 2;
          (await wait(() => one(".copia-acesso:enabled"))).click();
          step = 3;
          if (mode === "backupUI" || mode === "backupUILibraryCopy") {
            await click("Escolher pasta…");
            step = 4;
            await click("Copiar agora");
            step = 5;
            await wait(() => one(".copia-retorno")?.textContent.includes("Cópia salva e conferida."));
            if (!one(".copias").textContent.includes("as cópias antigas ficam no disco anterior")) return step;
            step = 6;
            await click("Trocar pasta…");
            await wait(() => one(".copia-linha h2")?.textContent === "Segundo");
          } else if (mode === "backupUIRestore" || mode === "backupUILibraryRestore") {
            await click("Mostrar chave");
            step = 7;
            let code = await wait(() => one("dialog[open] code")?.textContent);
            await click("Fechar");
            await wait(() => !one(".copia-dialogo"));
            step = 8;
            await click("Restaurar cópia…");
            async function choose(attempt) {
              step = attempt * 10 + 1;
              (await wait(() => one("#entrada-recuperacao:not([readonly])"))).value = code;
              step = attempt * 10 + 2;
              await click("Escolher arquivo…");
            }
            if (mode === "backupUIRestore") {
            await choose(8);
            step = 9;
            await wait(() => one(".copia-erro")?.textContent.includes("Não foi possível conferir a cópia"));
            if (one("dialog[open] dl")) return step;
            step = 91;
            const before = await post("notas", "ler", {caminho:"Oficina.md", inicio:0, soma:null});
            if (before.data?.conteudo !== btoa("# Alterada")) return step;
            }
            step = 10;
            await choose(10);
            step = 103;
            code = "";
            const values = await wait(() => one("dialog[open] dl"));
            step = 104;
            const counts = Object.fromEntries([...values.querySelectorAll("dt")].map(label =>
              [label.textContent, Number(label.nextElementSibling.textContent)]));
            if (counts.Fotos !== (mode === "backupUIRestore" ? 1 : 2) || counts.Notas !== 1 || counts.Tarefas !== 1) return step;
            step = 11;
            await click("Sim, restaurar");
            step = 111;
            await wait(() => one(".copia-fim h1")?.textContent === "Cópia restaurada");
          } else {
            step = 12;
            await wait(() => one(".copia-anterior"));
            step = 121;
            const note = await post("notas", "ler", {caminho:"Oficina.md", inicio:0, soma:null});
            const photo = await post("fotos", "ler", {purpose:"capa_painel", owner_id:null});
            if (!photo.data || note.data?.conteudo !== btoa("# Oficina")) return step;
            step = 13;
            await click("Copiar agora");
            await wait(() => one(".copia-retorno")?.textContent.includes("Cópia salva e conferida."));
            step = 131;
            const list = await post("copiaLocal", "listar");
            if (!list.ok || !list.data[0]?.notas) return step;
          }
          return 0;
        } catch { return step; }
        """#, arguments: ["mode": mode], in: nil, contentWorld: .page)
        let failed = result as? Int ?? -1
        guard failed == 0 else { proofMark("Falhou na etapa de cópia \(failed)"); exit(82) }
        proofMark("OK \(mode)")
        exit(0)
    }
}
#endif
