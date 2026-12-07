import { civilDate } from "./volume";

export interface OfxEntry {
  fitid: string;
  postedOn: string;
  type: string;
  cents: number;
  memo: string;
  reference: string | null;
}

export interface OfxStatement {
  bank: "748";
  currency: "BRL";
  accountType: "CHECKING";
  account: string;
  startOn: string;
  endOn: string;
  entries: OfxEntry[];
}

export const ofxLimits = { files: 24, fileBytes: 2_000_000, batchBytes: 5_000_000, entries: 12_000 };

const aggregate = new Set([
  "OFX", "SIGNONMSGSRSV1", "SONRS", "STATUS", "FI", "BANKMSGSRSV1", "STMTTRNRS", "STMTRS",
  "BANKACCTFROM", "BANKTRANLIST", "STMTTRN", "LEDGERBAL", "AVAILBAL",
]);
const entryFields = new Set(["TRNTYPE", "DTPOSTED", "TRNAMT", "FITID", "REFNUM", "MEMO",
  "DTUSER", "DTAVAIL", "CHECKNUM", "SIC", "PAYEEID", "NAME"]);
const types = new Set(["CREDIT", "DEBIT", "INT", "DIV", "FEE", "SRVCHG", "DEP", "ATM", "POS", "XFER",
  "CHECK", "PAYMENT", "CASH", "DIRECTDEP", "DIRECTDEBIT", "REPEATPMT", "OTHER"]);
const credit = new Set(["CREDIT", "DIV", "DEP", "DIRECTDEP"]);
const debit = new Set(["DEBIT", "FEE", "SRVCHG", "CHECK", "PAYMENT", "CASH", "DIRECTDEBIT", "REPEATPMT"]);

interface Node {
  name: string;
  text: string;
  children: Node[];
}

function invalid(): never {
  throw new Error("Estrutura ou dados do OFX inválidos.");
}

function parseTree(body: string) {
  const root: Node = { name: "", text: "", children: [] };
  const stack = [root];
  const tags = /<(\/?)([A-Z][A-Z0-9]*)>/gi;
  let cursor = 0;
  let leaf: Node | undefined;
  for (const tag of body.matchAll(tags)) {
    const between = body.slice(cursor, tag.index).trim();
    const name = tag[2].toUpperCase();
    if (leaf) {
      leaf.text = between;
      if (between.includes("<")) invalid();
    } else if (between) invalid();
    cursor = tag.index! + tag[0].length;
    const parent = stack[stack.length - 1];
    if (tag[1]) {
      if (leaf?.name !== name) {
        if (stack.length < 2 || parent.name !== name) invalid();
        stack.pop();
      }
      leaf = undefined;
    } else {
      const node: Node = { name, text: "", children: [] };
      parent.children.push(node);
      if (aggregate.has(name)) {
        stack.push(node);
        if (stack.length > 12) invalid();
        leaf = undefined;
      } else leaf = node;
    }
  }
  if (stack.length !== 1 || root.children.length !== 1 || body.slice(cursor).trim() || root.children[0].name !== "OFX") invalid();
  return root.children[0];
}

function one(node: Node, name: string, optional = false) {
  const values = node.children.filter((child) => child.name === name);
  if (values.length !== 1 && !(optional && !values.length)) invalid();
  return values[0];
}

function on(value: string) {
  const raw = /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2})(?:\.\d+)?)?(?:\[([+-]?\d{1,2}(?:\.\d+)?)(?::[A-Z][A-Z0-9+-]*)?\])?$/i.exec(value);
  if (!raw || (raw[4] && (+raw[4] > 23 || +raw[5] > 59 || +raw[6] > 59)) || (raw[7] && Math.abs(+raw[7]) > 14)) invalid();
  const date = civilDate(`${raw[1]}-${raw[2]}-${raw[3]}`);
  if (!date) invalid();
  return date;
}

function cents(value: string) {
  const parts = /^([+-]?)(\d{1,16})(?:\.(\d{1,2}))?$/.exec(value);
  if (!parts) invalid();
  const amount = BigInt(parts[2]) * 100n + BigInt((parts[3] ?? "").padEnd(2, "0"));
  if (amount > BigInt(Number.MAX_SAFE_INTEGER) || amount === 0n) invalid();
  return Number(parts[1] === "-" ? -amount : amount);
}

function description(value: string) {
  return value.replace(/&(amp|lt|gt|quot|apos);/g, (_, key: string) =>
    ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[key]!).normalize("NFC").replace(/\s+/g, " ").trim();
}

const identifier = /^[^\s]{1,120}$/;
const controls = /\p{Cc}/u;

export function parseSicrediOfx(bytes: ArrayBuffer): OfxStatement {
  if (!bytes.byteLength || bytes.byteLength > ofxLimits.fileBytes) throw new Error("Arquivo vazio ou acima de 2 MB.");
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { text = new TextDecoder("windows-1252").decode(bytes); }
  const start = text.search(/<OFX>/i);
  if (start < 0) invalid();
  const headers = new Map<string, string>();
  for (const line of text.slice(0, start).trim().split(/\r\n?|\n/).filter((value) => value.trim())) {
    const field = /^([A-Z]+):([^\r\n]+)$/i.exec(line.trim());
    if (!field || headers.has(field[1].toUpperCase())) invalid();
    headers.set(field[1].toUpperCase(), field[2].trim().toUpperCase());
  }
  if (headers.get("OFXHEADER") !== "100" || headers.get("DATA") !== "OFXSGML" || headers.get("VERSION") !== "102") {
    throw new Error("Formato incompatível. Use OFX 1.02 SGML do Sicredi.");
  }
  const root = parseTree(text.slice(start));
  const response = one(one(root, "BANKMSGSRSV1"), "STMTTRNRS");
  const status = one(response, "STATUS", true);
  if (status && one(status, "CODE").text !== "0") invalid();
  const statement = one(response, "STMTRS");
  const bank = one(statement, "BANKACCTFROM");
  if (one(statement, "CURDEF").text !== "BRL" || one(bank, "BANKID").text !== "748" || one(bank, "ACCTTYPE").text !== "CHECKING") {
    throw new Error("O extrato deve ser de uma conta corrente Sicredi em BRL.");
  }
  const account = one(bank, "ACCTID").text;
  if (!/^[0-9A-Za-z./-]{1,80}$/.test(account)) invalid();
  const list = one(statement, "BANKTRANLIST");
  const startOn = on(one(list, "DTSTART").text);
  const endOn = on(one(list, "DTEND").text);
  if (startOn > endOn) invalid();
  const entries = list.children.filter(({ name }) => name === "STMTTRN").map((row): OfxEntry => {
    if (row.children.some(({ name }) => !entryFields.has(name))) invalid();
    const fitid = one(row, "FITID", true)?.text;
    if (!fitid) throw new Error("Há lançamento sem FITID. Solicite uma extração válida para revisão.");
    const type = one(row, "TRNTYPE").text;
    const amount = cents(one(row, "TRNAMT").text);
    const postedOn = on(one(row, "DTPOSTED").text);
    const memo = description(one(row, "MEMO").text);
    const reference = one(row, "REFNUM", true)?.text || null;
    if (!identifier.test(fitid) || controls.test(fitid) || !types.has(type) || (credit.has(type) && amount < 0) || (debit.has(type) && amount > 0) ||
      postedOn < startOn || postedOn > endOn || !memo || memo.length > 500 || controls.test(memo) ||
      (reference && (reference.length > 120 || controls.test(reference)))) invalid();
    return { fitid, postedOn, type, cents: amount, memo, reference };
  });
  if (!entries.length) throw new Error("O extrato não contém lançamentos.");
  return { bank: "748", currency: "BRL", accountType: "CHECKING", account, startOn, endOn, entries };
}
