/** Exclusivo de financas-janela.spec. O roteiro fornece bytes inventados e um mês fixo.
 * Leituras e comandos do contrato exercitados na janela, sem tocar no disco da pessoa. */
import { dividirEmParcelas, somar } from "@app/base/dinheiro";
import { diaCivil } from "@app/base/tempo";
import type { PortaDeDados } from "@app/cliente/dados";
import * as contract from "@app/financas/contrato";
import * as finance from "@app/financas/dominio";

const today = diaCivil("2027-01-16");
const uuid = () => crypto.randomUUID();
type Bill = finance.Conta &
  contract.LinhaDaConta & {
    sentido: "pagar" | "receber";
    repeticao: contract.RepeticaoLida | null;
  };
type Entry = contract.LancamentoLido & finance.Lancamento;
type Bank = Omit<contract.ContaBancariaLida, "saldo"> & finance.ContaBancaria;
type Batch = NonNullable<contract.ImportacoesLidas>["lotes"][number] & {
  account: string;
  lines: finance.OcorrenciaImportada[];
  created: string[];
};
type Card = contract.FaturasLidas["cartao"];
type Item = contract.FaturaLida["itens"][number] & finance.LancadoNaFatura & { card: string };

export async function chooseStatement(): Promise<{ name: string; content: string } | null> {
  return Reflect.get(window, "testStatement") ?? null;
}

export function financeInMemory(base: PortaDeDados): PortaDeDados {
  const bills = new Map<string, Bill>();
  const banks = new Map<string, Bank>();
  const entries = new Map<string, Entry>();
  const goals = new Map<string, contract.MetaLida>();
  const cards = new Map<string, Card>();
  const items: Item[] = [];
  const budgets = new Map<string, { id: string; version: number; limits: finance.Limites }>();
  const batches: Batch[] = [];
  type Removed = {
    id: string;
    version: number;
    nome: string;
    valor: number | null;
    data: string | null;
    tipo: "contaAPagar" | "lancamento" | "meta" | "compra" | "itemDaFatura" | "aporte";
    parent?: string;
  };
  const mode = new URLSearchParams(location.search);
  const deleted = new Map<string, Removed>();
  if (mode.has("trash")) {
    for (const [tipo, nome, valor] of [
      ["aporte", "Oficina de verão", 5000],
      ["meta", "Câmera usada", 80000],
      ["itemDaFatura", "Ajuste de janeiro", 3500],
      ["compra", "Luminária", 13500],
      ["lancamento", "Ônibus", 550],
      ["contaAPagar", "Telefone", 4900],
    ] as const) {
      const id = uuid();
      deleted.set(id, { id, version: 2, nome, valor, data: "2027-01-08", tipo });
    }
  }
  function remove(id: string, version: number) {
    const bill = bills.get(id);
    const entry = entries.get(id);
    const goal = goals.get(id);
    const lines = items.filter((row) => (row.compra?.id ?? row.id) === id);
    const item = lines[0];
    const parent = active(goals).find((row) => row.aportes.some((part) => part.id === id));
    const part = parent?.aportes.find((row) => row.id === id);
    if (bill)
      deleted.set(id, {
        id,
        version,
        nome: bill.nome,
        valor: bill.valor,
        data: bill.vencimento,
        tipo: "contaAPagar",
      });
    else if (entry)
      deleted.set(id, {
        id,
        version,
        nome: entry.descricao,
        valor: entry.valor,
        data: entry.dia,
        tipo: "lancamento",
      });
    else if (goal)
      deleted.set(id, {
        id,
        version,
        nome: goal.nome,
        valor: goal.alvo,
        data: goal.prazo,
        tipo: "meta",
      });
    else if (item)
      deleted.set(id, {
        id,
        version,
        nome: item.descricao,
        valor: somar(lines.map((row) => row.valor)),
        data: item.dia,
        tipo: item.compra ? "compra" : "itemDaFatura",
      });
    else if (parent && part)
      deleted.set(id, {
        id,
        version,
        nome: parent.nome,
        valor: part.valor,
        data: part.dia,
        tipo: "aporte",
        parent: parent.id,
      });
    else throw new Error("Item ausente");
  }
  function emptyTrash() {
    for (const item of deleted.values()) {
      if (item.tipo === "contaAPagar") bills.delete(item.id);
      if (item.tipo === "lancamento") entries.delete(item.id);
      if (item.tipo === "meta") goals.delete(item.id);
    }
    for (const goal of goals.values())
      goal.aportes = goal.aportes.filter((part) => !deleted.has(part.id));
    for (const row of [...items])
      if (deleted.has(row.compra?.id ?? row.id)) items.splice(items.indexOf(row), 1);
    deleted.clear();
  }
  let hidden = mode.has("hidden");
  let version = 1;
  let fail = mode.has("failure");
  const privacy = () => ({ oculto: hidden, versaoDaPreferencia: version });
  const active = <T extends { id: string }>(table: Map<string, T>) =>
    [...table.values()].filter((row) => !deleted.has(row.id));
  const record = (
    description: string,
    amount: number,
    date: string,
    account: string | null,
    category: finance.Categoria | null,
    id: string = uuid(),
    payment = false,
  ) => {
    entries.set(id, {
      id,
      version: 1,
      descricao: description,
      valor: Math.abs(amount),
      dia: diaCivil(date),
      tipo: amount < 0 ? "saida" : "entrada",
      destino: null,
      conta: account,
      categoria: category,
      previsto: date > today,
      daBaixa: payment,
      daContaExcluida: false,
    });
  };
  function purchase(
    card: Card,
    id: string,
    description: string,
    category: finance.Categoria,
    amount: number,
    date: string,
    parts: number,
  ) {
    const first = finance.faturaDaCompra(diaCivil(date), card);
    dividirEmParcelas(amount, parts).forEach((valor, index) => {
      items.push({
        id: uuid(),
        version: 1,
        card: card.id,
        mes: finance.somarMeses(first, index),
        tipo: "parcela",
        descricao: description,
        categoria: category,
        valor,
        dia: date,
        parcela: index + 1,
        parcelas: parts,
        compra: { id, version: 1 },
      });
    });
  }
  function invoices(card: Card) {
    const lines = items.filter(
      (item) => item.card === card.id && !deleted.has(item.compra?.id ?? item.id),
    );
    return finance.calcularFaturas(lines, []).map((invoice) => {
      const dates = finance.datasDaFatura(invoice.mes, card);
      return {
        ...invoice,
        ...dates,
        situacao: finance.situacaoDaFatura(invoice, dates, today),
        itens: lines.filter((item) => item.mes === invoice.mes),
        pagamentos: [],
      };
    });
  }
  if (!mode.has("empty")) {
    const account = uuid();
    const deposit = uuid();
    banks.set(account, {
      id: account,
      version: 1,
      nome: "Conta do dia",
      tipo: "corrente",
      saldoInicial: 175000,
    });
    banks.set(deposit, {
      id: deposit,
      version: 1,
      nome: "Reserva",
      tipo: "poupanca",
      saldoInicial: 91000,
    });
    record("Oficina de gravura", 340000, "2027-01-03", account, "trabalho");
    record("Aluguel do ateliê", -115000, "2027-01-05", account, "moradia");
    record("Passe mensal", -18500, "2027-01-09", account, "transporte");
    record("Feira do bairro", -19570, "2027-01-12", account, "alimentacao");
    record("Livraria da praça", -8430, "2027-01-15", account, "educacao");
    for (const [nome, valor, day, sentido] of [
      ["Luz do ateliê", 14890, "16", "pagar"],
      ["Aulas de desenho", 24000, "17", "pagar"],
      ["Plano de celular", 5990, "22", "pagar"],
      ["Encomenda de gravuras", 78000, "23", "receber"],
    ] as const) {
      const id = uuid();
      bills.set(id, {
        id,
        version: 1,
        nome,
        valor,
        vencimento: diaCivil(`2027-01-${day}`),
        sentido,
        horaDoAviso: null,
        pagaEm: null,
        repeticao: null,
      });
    }
    budgets.set("2027-01", {
      id: uuid(),
      version: 1,
      limits: { moradia: 135000, alimentacao: 65000, educacao: 40000, transporte: 25000 },
    });
    const goal = uuid();
    goals.set(goal, {
      id: goal,
      version: 1,
      nome: "Viagem ao litoral",
      prazo: "2027-07-15",
      alvo: 250000,
      aportes: [{ id: uuid(), version: 1, dia: "2027-01-06", valor: 91000 }],
      ...finance.progressoDaMeta(250000, [91000]),
    });
    const card = { id: uuid(), version: 1, nome: "Horizonte", fechamento: 19, vencimento: 26 };
    cards.set(card.id, card);
    purchase(card, uuid(), "Mesa de desenho", "trabalho", 72000, "2027-01-06", 3);
  }
  const statement = contract.extratoImportado.omit({ choices: true });
  function mapping(input: unknown): finance.MapaDoExtrato {
    const { separador, ...options } = contract.mapaDoExtrato.parse(input);
    return separador ? { ...options, separador } : options;
  }
  function preview(input: unknown) {
    const file = statement.parse(input);
    const bytes = Uint8Array.from(atob(file.content), (char) => char.charCodeAt(0));
    const parsed =
      file.format === "ofx"
        ? { ...finance.lerExtratoOfx(bytes), separador: null }
        : finance.lerExtratoCsv(bytes, mapping(file.mapping));
    const vinculos = active(entries)
      .filter((row) => row.conta === file.account_id)
      .map((row) => ({
        id: row.id,
        version: row.version,
        tipo: "lancamento" as const,
        dia: row.dia,
        centavos: row.tipo === "saida" ? -row.valor : row.valor,
        description: row.descricao,
        account_id: row.conta,
        origin: "lancamento" as const,
      }));
    const importadas = batches.flatMap((batch) => (batch.revertido ? [] : batch.lines));
    return contract.respostaDaPreviaDeExtrato.parse({
      ...privacy(),
      codificacao: parsed.codificacao,
      separador: parsed.separador,
      linhas: hidden
        ? []
        : finance.preverExtrato(file.account_id, parsed.linhas, { importadas, vinculos }),
    });
  }
  function importFile(id: string, fields: unknown) {
    const file = contract.extratoImportado.parse(fields);
    const batch: Batch = {
      id,
      version: 1,
      account: file.account_id,
      lines: [],
      created: [],
      criadoEm: "2027-01-16T14:00:00Z",
      revertido: false,
      gravados: 0,
      vinculados: 0,
      baixas: 0,
      conhecidos: 0,
      erros: 0,
      ignorados: 0,
      desfeitos: 0,
      mantidos: [],
    };
    for (const line of preview(file).linhas) {
      if (line.situacao === "erro") {
        batch.erros++;
        continue;
      }
      if (line.situacao === "conhecida") {
        batch.conhecidos++;
        continue;
      }
      const choice = file.choices.find((item) => item.line === line.linha);
      if (!choice || choice.action === "ignorar") {
        batch.ignorados++;
        continue;
      }
      const registro = choice.action === "criar" ? uuid() : choice.target_id;
      if (choice.action === "criar") {
        record(
          line.descricao,
          line.centavos,
          line.dia,
          file.account_id,
          choice.category ?? null,
          registro,
        );
        batch.created.push(registro);
        batch.gravados++;
      } else batch.vinculados++;
      batch.lines.push({ ...line, conta: file.account_id, registro });
    }
    batches.unshift(batch);
  }

  return {
    conta: base.conta,
    async consultarComCorpo(name, input) {
      if (name !== "extratos/previa") throw new Error(name);
      return preview(input);
    },
    async consultar(name, params = {}, options) {
      const mes = params.mes ?? today.slice(0, 7);
      const id = params.id ?? "";
      const common = { ...privacy(), hoje: today, fuso: "America/Fortaleza", mes };
      const mask = (value: number | null) => (hidden ? null : value);
      const visible = [...entries.values()].filter((row) => row.daBaixa || !deleted.has(row.id));
      const contasBancarias = [...banks.values()];
      const temContasBancarias = banks.size > 0;
      const saldo = () => finance.saldoTotal(contasBancarias, visible, today);
      const paying = () =>
        finance.listaDoMes(
          active(bills).filter((b) => b.sentido === "pagar"),
          mes,
          today,
        );
      const expenses = () => visible.filter((row) => row.tipo === "saida" && !row.previsto);
      switch (name) {
        case "financasExcluidas":
          return {
            itens: [...deleted.values()]
              .reverse()
              .filter((item) => !item.parent || !deleted.has(item.parent))
              .map(({ parent, ...row }) => ({ ...row, valor: mask(row.valor) })),
          };
        case "contasDoMes":
          if (fail) {
            fail = false;
            throw new Error("Leitura recusada");
          }
          return {
            ...common,
            ...(hidden
              ? { contas: [], vencidas: [], aPagar: null, vencidasAPagar: null }
              : paying()),
          };
        case "previsaoDoMes": {
          const payable = paying();
          const incoming = finance.listaDoMes(
            active(bills).filter((b) => b.sentido === "receber"),
            mes,
            today,
          );
          return {
            ...common,
            receber: hidden ? [] : [...incoming.vencidas, ...incoming.contas],
            aPagar: mask(payable.aPagar + payable.vencidasAPagar),
            aReceber: mask(incoming.aPagar + incoming.vencidasAPagar),
          };
        }
        case "detalheDaConta": {
          const bill = bills.get(id);
          return !bill || hidden
            ? null
            : {
                ...common,
                ...bill,
                contasBancarias,
                contaBancaria: entries.get(id)?.conta ?? null,
                categoria: entries.get(id)?.categoria ?? null,
              };
        }
        case "extratoDoMes":
          return {
            ...common,
            temContasBancarias,
            saldo: mask(saldo()),
            resultado: mask(finance.resultadoDoMes(visible, mes, today)),
            contasBancarias: contasBancarias.map((bank) => ({
              ...bank,
              saldoInicial: mask(bank.saldoInicial),
              saldo: mask(finance.saldoDaConta(bank, visible, today)),
            })),
            lancamentos: hidden
              ? []
              : visible
                  .filter((row) => row.dia.startsWith(mes))
                  .sort((a, b) => b.dia.localeCompare(a.dia)),
          };
        case "orcamentoDoMes": {
          const budget = budgets.get(mes);
          const limites = budget?.limits ?? {};
          const { de, ate } = finance.limitesDoMes(mes);
          return {
            ...common,
            orcamento: hidden
              ? null
              : {
                  registro: budget ?? null,
                  limites,
                  anterior: budgets.get(finance.somarMeses(mes, -1))?.limits ?? {},
                  ...finance.calcularOrcamento(
                    limites,
                    finance.gastosPorCategoria(expenses(), de, ate),
                  ),
                },
          };
        }
        case "gastosDoPeriodo": {
          const { periodo } = contract.periodoPedido.parse(params);
          return {
            ...common,
            periodo,
            gastos: hidden ? null : finance.gastosDoPeriodo(periodo, today, expenses()),
          };
        }
        case "gastosDoDia":
          return {
            ...common,
            dia: params.dia,
            lancamentos: hidden ? [] : expenses().filter((row) => row.dia === params.dia),
          };
        case "metasDaConta":
          return {
            ...common,
            metas: hidden
              ? []
              : active(goals).map((goal) => {
                  const aportes = goal.aportes.filter((part) => !deleted.has(part.id));
                  return {
                    ...goal,
                    aportes,
                    ...finance.progressoDaMeta(
                      goal.alvo,
                      aportes.map((row) => row.valor),
                    ),
                  };
                }),
          };
        case "cartoes": {
          const cartoes = active(cards).map((card) => {
            const first = invoices(card)[0];
            return { ...card, credito: 0, proxima: first ? { ...first, vencidas: 0 } : null };
          });
          const faltaPagar = somar(cartoes.map((card) => card.proxima?.aberto ?? 0));
          const total = saldo();
          return {
            ...common,
            temContasBancarias,
            cartoes: hidden ? [] : cartoes,
            faltaPagar: mask(faltaPagar),
            saldoApos: total === null ? null : mask(total - faltaPagar),
          };
        }
        case "faturasDoCartao": {
          const cartao = cards.get(id);
          if (!cartao || hidden) return null;
          const faturas = invoices(cartao);
          return {
            ...common,
            cartao,
            faturas,
            totalAberto: somar(faturas.map((row) => row.aberto)),
            contasBancarias,
            lancamentos: expenses(),
          };
        }
        case "importacoesDeExtrato":
          return {
            ...common,
            formato: null,
            lotes: hidden ? [] : batches.filter((batch) => batch.account === id),
          };
        default:
          return base.consultar(name, params, options);
      }
    },
    async enviar(op) {
      const { command, operation_id, entity_id: id } = op;
      const fields = Object.fromEntries(
        Object.entries(op.changes).map(([key, value]) => [key, value.next]),
      );
      const next = (op.observed_version ?? 0) + 1;
      const bill = bills.get(id);
      switch (command) {
        case "mudarValoresOcultos":
          hidden = contract.valoresOcultos.parse(fields).hidden;
          version = next;
          break;
        case "criarContaAPagar":
        case "criarRepeticao":
        case "editarContaAPagar": {
          const rule = command === "criarRepeticao" ? contract.repeticaoNova.parse(fields) : null;
          const data = contract.contaNova.parse({
            ...(bill && {
              name: bill.nome,
              due_on: bill.vencimento,
              amount_cents: bill.valor,
              alert_time: bill.horaDoAviso,
              direction: bill.sentido,
            }),
            ...fields,
            ...(rule && { due_on: rule.starts_on }),
          });
          bills.set(id, {
            id,
            version: next,
            nome: data.name,
            valor: data.amount_cents,
            vencimento: diaCivil(data.due_on),
            pagaEm: bill?.pagaEm ?? null,
            horaDoAviso: data.alert_time,
            sentido: data.direction ?? "pagar",
            repeticao: rule
              ? {
                  id: uuid(),
                  version: 1,
                  frequencia: rule.frequency,
                  nome: data.name,
                  valor: data.amount_cents,
                  horaDoAviso: data.alert_time,
                  ate: rule.until_on,
                  pausada: false,
                  sucessora: null,
                }
              : (bill?.repeticao ?? null),
          });
          break;
        }
        case "pagarConta": {
          if (!bill) throw new Error(command);
          const payment = contract.pagamento.parse(fields);
          bill.pagaEm = diaCivil(payment.paid_on);
          bill.version = next;
          record(
            bill.nome,
            bill.sentido === "receber" ? bill.valor : -bill.valor,
            bill.pagaEm,
            payment.account_id ?? null,
            payment.category ?? null,
            id,
            true,
          );
          break;
        }
        case "desfazerPagamento":
          if (!bill) throw new Error(command);
          bill.pagaEm = null;
          bill.version = next;
          entries.delete(id);
          break;
        case "excluirContaAPagar":
        case "excluirLancamento":
        case "excluirAporte":
        case "excluirCompra":
        case "excluirItemDaFatura":
        case "excluirMeta":
          remove(id, next);
          break;
        case "restaurarContaAPagar":
        case "restaurarLancamento":
        case "restaurarAporte":
        case "restaurarCompra":
        case "restaurarItemDaFatura":
        case "restaurarMeta":
          if (deleted.get(id)?.version !== op.observed_version || !deleted.delete(id))
            throw new Error("Item ausente");
          break;
        case "esvaziarFinancasExcluidas":
          if (id !== base.conta || Object.keys(fields).length) throw new Error(command);
          emptyTrash();
          break;
        case "criarContaBancaria":
        case "editarContaBancaria": {
          const old = banks.get(id);
          const bank = contract.contaBancariaNova.parse({
            name: old?.nome,
            kind: old?.tipo,
            initial_cents: old?.saldoInicial,
            ...fields,
          });
          banks.set(id, {
            id,
            version: next,
            tipo: bank.kind,
            nome: bank.name,
            saldoInicial: bank.initial_cents,
          });
          break;
        }
        case "criarLancamento":
        case "editarLancamento": {
          const old = entries.get(id);
          const entry = contract.lancamentoNovo.parse({
            kind: old?.tipo,
            description: old?.descricao,
            account_id: old?.conta,
            destination_id: old?.destino,
            occurred_on: old?.dia,
            category: old?.categoria,
            amount_cents: old?.valor,
            ...fields,
          });
          entries.set(id, {
            id,
            version: next,
            tipo: entry.kind,
            descricao: entry.description,
            conta: entry.account_id,
            destino: entry.destination_id,
            dia: diaCivil(entry.occurred_on),
            categoria: entry.category,
            valor: entry.amount_cents,
            previsto: entry.occurred_on > today,
            daBaixa: false,
            daContaExcluida: false,
          });
          break;
        }
        case "criarOrcamento":
        case "editarOrcamento": {
          const month = [...budgets].find(([, item]) => item.id === id)?.[0];
          const plan = contract.orcamentoNovo.parse({ month, ...fields });
          budgets.set(plan.month, { id, version: next, limits: plan.limits });
          break;
        }
        case "criarMeta":
        case "editarMeta": {
          const old = goals.get(id);
          const goal = contract.metaNova.parse({
            name: old?.nome,
            target_cents: old?.alvo,
            due_on: old?.prazo,
            ...fields,
          });
          const aportes = old?.aportes ?? [];
          goals.set(id, {
            id,
            version: next,
            nome: goal.name,
            alvo: goal.target_cents,
            prazo: goal.due_on,
            aportes,
            ...finance.progressoDaMeta(
              goal.target_cents,
              aportes.map((row) => row.valor),
            ),
          });
          break;
        }
        case "registrarAporte": {
          const data = contract.aporteNovo.parse(fields);
          const goal = goals.get(data.goal_id);
          if (!goal) throw new Error(command);
          goal.aportes.unshift({
            id,
            version: next,
            dia: data.contributed_on,
            valor: data.amount_cents,
          });
          Object.assign(
            goal,
            finance.progressoDaMeta(
              goal.alvo,
              goal.aportes.map((row) => row.valor),
            ),
          );
          break;
        }
        case "criarCartao":
        case "editarCartao": {
          const old = cards.get(id);
          const card = contract.cartaoNovo.parse({
            name: old?.nome,
            closing_day: old?.fechamento,
            due_day: old?.vencimento,
            ...fields,
          });
          cards.set(id, {
            id,
            version: next,
            nome: card.name,
            fechamento: card.closing_day,
            vencimento: card.due_day,
          });
          break;
        }
        case "criarCompra": {
          const data = contract.compraNova.parse(fields);
          const card = cards.get(data.card_id);
          if (!card) throw new Error(command);
          purchase(
            card,
            id,
            data.description,
            data.category,
            data.amount_cents,
            data.bought_on,
            data.installments,
          );
          break;
        }
        case "importarExtrato":
          importFile(id, fields);
          break;
        case "reverterExtrato": {
          const batch = batches.find((item) => item.id === id);
          if (!batch) throw new Error(command);
          batch.revertido = true;
          batch.version = next;
          batch.desfeitos = batch.lines.length;
          for (const key of batch.created) entries.delete(key);
          break;
        }
        default:
          return base.enviar(op);
      }
      return {
        operation_id,
        entity_id: id,
        result: "applied",
        version: next,
        change_number: 1,
        code: null,
        message: null,
      };
    },
  };
}
