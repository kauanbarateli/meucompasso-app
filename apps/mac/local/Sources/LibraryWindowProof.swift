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
          {
            const area = "#financas", panel = '[data-block="financas"]';
            const act = name => click(name, area);
            const mark = label => window.webkit.messageHandlers.prova.postMessage("confere "+label);
            const has = (sel, value) => wait(() => all(sel).some(node=>node.textContent.includes(value)),sel+" "+value);
            const noPopup = () => wait(() => !one(dialog),"fechar");
            const balance = value => has(".financas-grande",value);
            const spent = value => has(".financas-gasto",value);
            const begin = async key => {
              (await wait(()=>one(".financas-criar summary"),"Criar")).click();
              await click(key, ".financas-criar");
              await wait(()=>one(dialog),"diálogo "+key);
            };
            const edit = async (sel,key) => {
              (await wait(()=>all(sel+" button").find(b=>b.textContent.includes(key)),key)).click();
              await wait(()=>one(dialog),"editar "+key);
            };
            const save = async (name="Salvar") => {
              await confirm(name);
              await noPopup();
            };
            const select = async (key, text) => {
              const field = await wait(()=>one(dialog+' select[id$="-'+key+'"]'),key);
              const option = await wait(()=>[...field.options].find(o=>o.textContent.trim()===text), text);
              field.value = option.value;
              field.dispatchEvent(new Event("change",{bubbles:true}));
              await pause(75);
            };
            const banks = async () => {
              await balance("2.804,21");
              await has(".financas-bancos","2.094,21");
              await has(".financas-bancos","710,00");
              await has(".financas-lancamentos","Pincéis");
              await has(".financas-lancamentos","Reserva de viagem");
              await has(".financas-do-mes","Luz da oficina");
              if (one(".financas-lancamentos").textContent.includes("Papelaria")) throw Error("reversão");
            };
            const remove = async () => {
              await edit(".financas-lancamentos","Pincéis");
              await save("Excluir");
              await balance("2.850,00");
            };
            const covered = async () => {
              await has(area,"Valores ocultos");
              if (/R\$|\d+,\d\d|Pincéis|Luz da oficina/.test(one(area).textContent)) throw Error("privacidade");
            };
            await menu("financas");
            if(mode.endsWith("Create")){
              await has(".financas-grande","Sem saldo");
              for(const [name,value,total] of [["Conta do dia","2350,00","2.350,00"],["Reserva","500,00","2.850,00"]]){
                await act("Adicionar conta bancária");
                await fill("nome",name); await fill("saldo",value); await save();
                await balance(total);
              }
              mark("duas contas 2850,00");
              await act("Novo lançamento");
              await fill("descricao","Pincéis"); await fill("valor","45,79"); await select("conta","Conta do dia");
              const today=one(dialog+' input[type="date"]').value;
              await save();
              await balance("2.804,21"); await spent("45,79");
              mark("despesa 45,79 e saldo 2804,21");
              await begin("Transferência");
              await fill("descricao","Reserva de viagem"); await fill("valor","210,00");
              await select("de","Conta do dia"); await select("para","Reserva"); await save();
              await has(".financas-bancos","710,00"); await has(".financas-bancos","2.094,21");
              await balance("2.804,21"); await spent("45,79");
              mark("transferência 210,00 sem alterar gasto ou saldo total");
              await act("Nova conta"); await fill("nome","Luz da oficina"); await fill("valor","115,22");
              await fill("vencimento",today); await save("Salvar conta");
              await edit(".financas-do-mes","Luz da oficina"); await confirm("Registrar pagamento");
              await select("banco","Conta do dia"); await save("Confirmar pagamento");
              await balance("2.688,99"); await spent("161,01");
              await click("Desfazer",".financas-desfazer");
              await banks(); await spent("45,79"); mark("baixa 115,22 e desfazer recuperaram os dois totais");
              await shot("resumo");
              await act("Importar extrato"); await select("conta","Conta do dia");
              await confirm("Escolher arquivo"); await has(dialog,"oficina.csv");
              await confirm("Ver prévia"); await has(dialog,"Papelaria"); await shot("extrato");
              await confirm("Confirmar importação"); await has(dialog,"Importação concluída");
              await balance("2.781,11"); await spent("68,89");
              mark("extrato CSV acrescentou 23,10");
              await confirm("Desfazer importação"); await confirm("Confirmar desfazer importação");
              await has(dialog,"Importação desfeita."); await save("Cancelar");
              await banks(); await spent("45,79"); mark("reversão preservou os anteriores");
              await begin("Cartão");
              await fill("nome","Horizonte"); await select("fechamento","Dia 20"); await select("vencimento","Dia 27");
              await save(); await has(".cartoes-lista","Horizonte");
              await begin("Compra no cartão"); await fill("descricao","Papel de algodão");
              await fill("valor","100,00"); await fill("parcelas","3"); await fill("dia",today.slice(0,8)+"01");
              await wait(()=>all(".cartoes-parcelas li").length===3,"três parcelas");
              await has(".cartoes-parcelas","33,34"); await has(".cartoes-parcelas","33,33");
              one(".cartoes-parcelas").scrollIntoView({block:"nearest"});
              await shot("parcelas"); await save();
              await has(".cartoes-lista","33,34"); await balance("2.804,21");
              mark("parcelamento sem débito antes de pagar a fatura");
              await act("Ocultar valores"); await covered();
            }else if(mode.endsWith("Read")){
              await covered(); await menu("painel"); await has(panel,"Valores ocultos");
              if (/R\$|\d+,\d\d/.test(one(panel).textContent)) throw Error("valor no painel");
              await shot("oculto");
              await click("Mostrar valores",panel); await has(panel,"2.804,21"); await has(panel,"Luz da oficina");
              await click("Ver finanças",panel); await banks();
              await has(".cartoes-lista","33,34");
              await act("Ver faturas de Horizonte"); await has(dialog,"Papel de algodão"); await shot("fatura"); await save("Fechar");
              mark("preferência, lançamento, transferência e parcelas após reabrir");
            }else if(mode.endsWith("Purge")){
              await banks(); await remove();
              await act("Excluídas"); await has(".financas-excluidas","Pincéis");
              await shot("financas-excluidas"); await act("Restaurar Pincéis");
              await wait(()=>one(".financas-excluidas")?.textContent.includes("Item restaurado."),"restaurou");
              await act("Visão geral"); await banks(); mark("exclusão e restauração 2850,00 e 2804,21");
              await remove(); mark("excluído novamente depois da cópia");
            }else if(mode.endsWith("Reopen")){
              await banks(); await has(".cartoes-lista","33,34");
              await shot("recuperada");
              mark("cópia recuperou saldo, duas contas, transferência, lançamento, vencimento e cartão");
            }
          }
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
