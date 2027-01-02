#if PROVA_LOCAL
import WebKit

@MainActor
enum LibraryWindowProof {
    static func run(_ mode: String, in view: WKWebView) async throws {
        // Somente a janela isolada da prova pode ir para a galeria. Os dois modos
        // de Ajustes (cópia e chave) executam outro roteiro, sem esta sinalização.
        let capture = CommandLine.arguments.last == "0"
        if capture, let number = view.window?.windowNumber { proofMark("janela \(number)") }
        let result = try await view.callAsyncJavaScript(#"""
        const all = s => [...document.querySelectorAll(s)].filter(el => el.getClientRects().length);
        const one = s => all(s).at(-1);
        const pause = ms => new Promise(done => setTimeout(done, ms));
        async function shot(label) {
          if (!capture) return;
          await document.fonts.ready;
          await pause(500);
          window.webkit.messageHandlers.prova.postMessage("foto "+label);
          await pause(1200);
        }
        const dialog = "dialog[open]";
        const main = "#biblioteca";
        async function wait(test, label) {
          for (let i = 0; i < 300; i++) {
            const value = test();
            if (value) return value;
            await pause(25);
          }
          throw Error(label);
        }
        const named = (name, scope = main) => all(scope + " button").find(b =>
          !b.disabled && b.getAttribute("aria-disabled") !== "true" &&
          (b.getAttribute("aria-label") || b.textContent).trim() === name);
        async function click(name, scope = main) {
          (await wait(() => named(name, scope), name)).click();
          await pause(90);
        }
        const confirm = name => click(name, dialog);
        const menu = async name => {
          (await wait(() => document.querySelector('aside a[href="#'+name+'"]'), name)).click();
          await wait(() => one("#"+name+" h1"),name);
        };
        async function fill(suffix, value) {
          const field = await wait(() => one(dialog + ' input[id$="-'+suffix+'"]'),suffix);
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, value);
          field.dispatchEvent(new Event("input", {bubbles:true}));
          await pause(60);
        }
        const shown = (name, path) => {
          const image = named(name)?.querySelector("img[data-pronta=true]");
          return image?.naturalWidth > 0 && image.getAttribute("src")?.startsWith(path);
        };
        const cover = "Mar aberto", local = "Entardecer", offline = "Ilha de papel";
        const both = async () => {
          await wait(() => shown(cover,"/api/v1/capas/731"),"capa do catálogo");
          await wait(() => shown(local,"/api/v1/fotos/"),"foto particular");
          await wait(() => named(offline)?.querySelector("svg"),"ilustrada");
        };
        const info = async () => {
          const reply = await window.webkit.messageHandlers.ponte.postMessage({
            contract:"ponte-mac/v1", type:"fotos", action:"livros"
          });
          if (!reply.ok) throw Error("referências de fotos");
          return Object.entries(reply.data);
        };
        const history = () => wait(() => one('[aria-label="Registros de leitura"]')?.textContent.includes("163"),"histórico");
        try {
          await menu("biblioteca");
          if (mode === "backupUILibraryCreate") {
            for (const name of [offline, cover, local]) {
              await click("Adicionar livro");
              await fill("titulo",name);
              if (name === local) {
                await confirm("Escolher foto");
                await confirm("Aplicar recorte");
                await wait(() => one(dialog)?.textContent.includes("Foto própria"), "recorte");
              } else {
                await confirm("Buscar na internet");
                if (name === offline) {
                  await wait(() => one(dialog)?.textContent.includes("A busca está indisponível."), "sem rede");
                  await shot("sem-rede");
                } else {
                  (await wait(() => one('button[aria-label^="Escolher capa de Mar aberto"]:enabled'),"resultado")).click();
                  await wait(() => one(dialog)?.textContent.includes("Capa da internet"),"escolha de capa");
                }
              }
              await confirm("Adicionar ao painel");
              await wait(() => !one(dialog) && named(name), "inserir "+name);
            }
            await both();
            await shot("estante");
            await click(local);
            await click("Iniciar leitura");
            await confirm("Começar");
            await wait(() => named("Pausar",dialog), "andando");
            await pause(1250);
            await confirm("Pausar");
            await wait(() => named("Retomar",dialog) && one('[role="timer"]').textContent !== "00:00:00", "pausa");
          } else if (mode === "backupUILibraryRead") {
            await both();
            await click(local);
            await click("Voltar à leitura");
            await wait(() => named("Retomar",dialog) && one(dialog).textContent.includes(local), "reabriu pausado");
            const clock = one('[role="timer"]').textContent;
            await pause(1100);
            if (clock === "00:00:00" || clock !== one('[role="timer"]').textContent) throw Error("tempo pausado");
            await shot("pausa");
            await confirm("Retomar");
            await wait(() => named("Pausar",dialog), "retomou");
            await confirm("Terminar");
            await fill("pagina","163");
            await confirm("Salvar leitura");
            await history();
            await menu("painel");
            await wait(() => one('[data-block="biblioteca"]')?.textContent.includes(local) &&
              one('[data-block="biblioteca"] img[data-pronta=true]')?.naturalWidth === 800, "painel");
            one('[data-block="biblioteca"]').scrollIntoView({block:"nearest"});
            await shot("painel");
          } else if (mode === "backupUILibraryPurge") {
            await both();
            const ref = JSON.stringify(await info());
            if (ref === "[]") throw Error("foto ausente");
            for (const restore of [true,false]) {
              await click(local);
              await click("Editar "+local);
              await confirm("Excluir obra");
              (await wait(() => one('dialog[open] button[type="submit"]:enabled')?.textContent.trim()==="Excluir obra" &&
                one('dialog[open] button[type="submit"]:enabled'),"confirmar exclusão")).click();
              await wait(() => !one(dialog) && !named("Editar "+local), "obra excluída");
              await click("Excluídas");
              await wait(() => named("Restaurar "+local), "na lixeira");
              if (JSON.stringify(await info()) !== ref) throw Error("perdeu foto na lixeira");
              if (restore) {
                await shot("excluidas");
                await click("Restaurar "+local);
                await wait(() => !named("Restaurar "+local), "restaurar");
                await click("Biblioteca");
                await both();
              } else {
                await click("Esvaziar");
                await confirm("Esvaziar");
                await wait(() => one(main).textContent.includes("Nenhuma obra excluída."),"esvaziar");
                if ((await info()).length) throw Error("referência órfã");
              }
            }
          } else if (mode === "backupUILibraryReopen") {
            await both();
            await click(local);
            await history();
            await shot("restaurada");
          } else throw Error("modo");
          return "ok";
        } catch (e) {
          // Só rótulos da prova. Esta janela não abre a chave de recuperação.
          return String(e) + " / " + (one('[role="alert"]') || one(dialog+" h2") || one("h1"))?.textContent.slice(0,70);
        }
        """#, arguments: ["mode": mode, "capture": capture], in: nil, contentWorld: .page)
        guard let mark = result as? String, mark == "ok" else {
            proofMark("Falhou: \(result as? String ?? "sem retorno")")
            exit(85)
        }
        proofMark("OK \(mode)")
        exit(0)
    }
}
#endif
