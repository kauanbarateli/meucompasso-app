#if PROVA_LOCAL
import Foundation
import UserNotifications

/// Somente o destino final é simulado: a fila contém os pedidos nativos já montados.
@MainActor
final class NotificationTrial {
    private let mode = CommandLine.arguments.dropFirst().first ?? ""
    var enabled: Bool {
        Bundle.main.bundleIdentifier?.hasSuffix(".prova") == true &&
            ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true" &&
            (mode.hasPrefix("notice") || mode.hasPrefix("cu"))
    }
    var requests: [String: UNNotificationRequest] = [:]
    private var asks = 0
    func permission(ask: Bool) -> String {
        if ask { asks += 1 }
        return mode == "noticeDenied" ? "denied" : "on"
    }

    func handle(_ message: String, _ owner: LocalNotifications) -> Any? {
        guard enabled else { return nil }
        if message == "proof" {
            let rows = requests.values.map { request -> [String: Any] in
                let trigger = request.trigger as? UNCalendarNotificationTrigger
                return ["id": request.identifier, "route": request.content.userInfo,
                        "title": request.content.title, "body": request.content.body,
                        "time": trigger?.nextTriggerDate()?.timeIntervalSince1970 ?? 0]
            }
            return ["asks": asks, "rows": rows] as [String: Any]
        }
        if message.hasPrefix("click:"), let request = requests[String(message.dropFirst(6))],
           let route = request.content.userInfo as? [String: String] {
            owner.open(route)
            return true
        }
        return nil
    }

    // Medição independente, sem pedir nem conceder permissão. Nenhum som ou disparo
    // durante a prova. Conta o que o sistema manteve, além do retorno de add.
    func probe() async {
        guard enabled, mode == "noticeProbe" else { exit(75) }
        let center = UNUserNotificationCenter.current()
        let status: Int = await withCheckedContinuation { done in
            center.getNotificationSettings { @Sendable settings in
                done.resume(returning: settings.authorizationStatus.rawValue)
            }
        }
        proofMark("autorização real \(status)")
        var accepted = 0
        var failure = 0
        let keys = (1...80).map { "notice-trial-\($0)" }
        for (n, key) in keys.enumerated() {
            let content = UNMutableNotificationContent()
            content.title = "Ensaio"
            let time = UNTimeIntervalNotificationTrigger(timeInterval: Double(3600 + n * 60), repeats: false)
            let request = UNNotificationRequest(identifier: key, content: content, trigger: time)
            let code: Int = await withCheckedContinuation { done in
                center.add(request) { @Sendable error in done.resume(returning: (error as NSError?)?.code ?? 0) }
            }
            if code == 0 { accepted += 1 } else { failure = code }
        }
        let held: Int = await withCheckedContinuation { done in
            center.getPendingNotificationRequests { @Sendable requests in
                done.resume(returning: requests.filter { keys.contains($0.identifier) }.count)
            }
        }
        center.removePendingNotificationRequests(withIdentifiers: keys)
        proofMark("macOS real 80 pedidos, aceitos \(accepted), pendentes \(held), erro \(failure)")
    }
}
#endif

#if PROVA_LOCAL
import WebKit

extension NotificationTrial {
    func exercise(_ mode: String, in view: WKWebView) async throws {
        guard enabled, let number = view.window?.windowNumber else { exit(76) }
        proofMark("janela \(number)")
        let result = try await view.callAsyncJavaScript(#"""
        const pause = ms => new Promise(resolve => setTimeout(resolve,ms));
        const mark = text => window.webkit.messageHandlers.prova.postMessage(text);
        const post = value => window.webkit.messageHandlers.localNotifications.postMessage(value);
        const all = s => [...document.querySelectorAll(s)].filter(el => el.getClientRects().length);
        const one = s => all(s).at(-1);
        async function wait(fn, title) {
          for (let n=0;n<240;n++) {
            const value = await fn();
            if (value) return value;
            await pause(40);
          }
          throw Error(title);
        }
        async function shot(label) {
          await document.fonts.ready;
          await pause(450);
          mark("foto "+label);
          await pause(1200);
        }
        function check(ok,title) { if (!ok) throw Error(title); }
        async function click(name) {
          const button = await wait(() => all("button").find(el => !el.disabled &&
            (el.getAttribute("aria-label") || el.textContent).trim() === name),name);
          button.click();
          await pause(120);
        }
        const proof = () => post("proof");
        const find = async type => (await proof()).rows.find(row => row.route.tipo === type);
        async function rows(count) {
          return wait(async () => {
            const result = await proof();
            return result.rows.length === count && result;
          }, "esperava "+count+" pendentes");
        }
        const title = "Conferir as pranchas";
        const revised = "Revisar as pranchas";
        const bill = "Papel R$ 480,00";
        const agenda = "Visita ao ateliê";
        const dialog = "dialog[open]";
        await wait(() => window.noticeProof && window.flushNotices && one(".notice-button"), "cliente");
        await window.flushNotices();
        check((await proof()).asks === 0, "permissão sem gesto");
        const { create, send, list } = window.noticeProof;
        if (mode === "noticeCreate" || mode === "noticeDenied") {
          await click("Avisos");
          await click("Preferências");
          const state = () => one("#notice-status")?.textContent || "";
          await wait(() => state().includes("pede permissão"),"explicação");
          check((await proof()).asks === 0, "permissão antes do botão");
          if (mode === "noticeCreate") await shot("preferencias");
          await click("Ligar avisos no Mac");
          await wait(() => state().includes(mode === "noticeDenied" ? "bloqueou" : "aparecem"),"permissão");
          check((await proof()).asks === 1,"um pedido");
          if (mode === "noticeDenied") {
            await shot("negada");
            await rows(0);
            await click("Avisos");
            await wait(() => one(".avisos-lista")?.textContent.includes(revised), "central sem permissão");
            await shot("sem-permissao");
            return true;
          }
          const local = new Date();
          const day = n => new Date(Date.UTC(local.getFullYear(),local.getMonth(),local.getDate()+n)).toISOString().slice(0,10);
          const id = await create("criarTarefa",{title,description:"",due_on:day(1),due_time:"14:00"});
          await send("marcarAviso",id,null,{item_type:{next:"tarefa"},lead:{next:"na_hora"},hour:{next:null}});
          await rows(1);
          const initial = await find("tarefa");
          check(initial.route.item === id && initial.title === title,"origem da tarefa");
          const change = (field,seen,next) => ({[field]:{seen,next}});
          await send("editarTarefa",id,1,{...change("due_on",day(1),day(1)),...change("due_time","14:00","15:00")});
          const moved = await wait(async () => {
            const row = await find("tarefa");
            return row && row.id !== initial.id && row;
          },"mudança de horário");
          check(moved.time-initial.time===3600,"UTC");
          await send("editarTarefa",id,2,change("title",title,revised));
          await wait(async () => (await find("tarefa"))?.title === revised,"novo título");
          check((await find("tarefa")).id === moved.id,"mesmo identificador");
          await create("criarContaAPagar",{name:bill,amount_cents:12345,due_on:day(1),alert_time:"11:00"});
          const event = await create("criarEvento",{title:agenda,category:"work",location:"",description:"",
            quando:{schedule:{date:day(1),time:"09:30",time_zone:Intl.DateTimeFormat().resolvedOptions().timeZone,duration_minutes:30},recurrence:null}});
          const set = await rows(3);
          const calendar = await find("compromisso");
          check(calendar.route.evento === event && calendar.route.dia === day(1),"evento e dia");
          for (const row of set.rows) {
            const origin = (await list()).notificacoes.find(n => n.id === row.id);
            check(origin && Date.parse(origin.disparo) === row.time*1000,"instante UTC");
          }
          mark("OK horários UTC, título, substituição, três origens");
          await click("Avisos");
          await wait(() => one(".avisos-lista")?.textContent.includes(agenda),"central");
          await shot("proximos");
        } else if (mode === "noticeDelete") {
          await rows(3);
          const task = await find("tarefa");
          await send("excluirTarefa",task.route.item,3,{});
          await rows(2);
          check(!(await find("tarefa")),"aviso da excluída");
          await click("Avisos");
          await wait(() => one(".avisos-lista")?.textContent.includes(agenda),"central após exclusão");
          check(!one(".avisos-lista").textContent.includes(revised),"excluída na central");
          await shot("exclusao");
        } else if (mode === "noticeReopen") {
          await rows(3);
          check((await find("tarefa")).title===revised,"tarefa restaurada");
          await click("Avisos");
          await wait(() => one(".avisos-lista")?.textContent.includes(revised),"central restaurada");
          check(!/480|123,45/.test(one(".avisos-lista").textContent),"valor após restauração");
          await shot("restaurada");
          await click("Preferências");
          await click("Desligar no Mac");
          await rows(0);
        } else if (mode === "noticeHide") {
          await rows(3);
          await send("mudarValoresOcultos","00000000-0000-7000-8000-000000000001",1,{hidden:{seen:false,next:true}});
          await window.flushNotices();
          const row = await find("contaapagar");
          check(row.title === "Conta a pagar" && !/480|123,45/.test(row.title+row.body),"valor no Mac");
          check((await list()).notificacoes.some(n=>n.tipo==="contaapagar" && n.titulo==="Conta a pagar"),"valor na lista");
          await click("Avisos");
          await wait(() => one(".avisos-lista")?.textContent.includes("Conta a pagar"), "mascarar conta");
          check(!/480|123,45/.test(one(".avisos-lista").textContent),"valor na central");
          await shot("ocultos");
        } else {
          await rows(3);
          const type = mode === "noticeTask" ? "tarefa" : mode === "noticeEvent" ? "compromisso" : "contaapagar";
          const row = await find(type);
          await post("click:"+row.id);
          const expected = type === "tarefa" ? revised : type === "compromisso" ? agenda : bill;
          await wait(() => all(dialog).some(el => el.textContent.includes(expected) ||
            [...el.querySelectorAll("input,textarea")].some(control => control.value===expected)), "destino "+type);
          if (type === "compromisso") check(one(dialog).textContent.includes(row.route.dia.split("-").reverse().join("/")),"dia");
          await shot(type);
        }
        return true;
        """#, arguments: ["mode": mode], in: nil, contentWorld: .page)
        guard result as? Bool == true else { exit(77) }
    }
}
#endif
