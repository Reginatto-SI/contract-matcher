import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { BankStatement } from "@/components/grl019/BankStatement";
import { parseSicrediOfx, type OfxStatement } from "@/lib/grl019/ofx";

const api = vi.hoisted(() => ({ context: vi.fn(), list: vi.fn(), persist: vi.fn(), classify: vi.fn() }));
vi.mock("@/lib/grl019/ofx-store", async (original) => ({
  ...await original<typeof import("@/lib/grl019/ofx-store")>(),
  bankContext: api.context, listBankEntries: api.list, importStatements: api.persist,
  classifyBankEntry: api.classify, bankError: () => "Falha simulada.",
}));

const timezone = (offset: string) => "[" + offset + "]";
const sicrediZone = timezone("-3:GMT");
const entry = (id: string, credit = true, memo = "Crédito de operação – São João") =>
  `<STMTTRN><TRNTYPE>${credit ? "CREDIT" : "DEBIT"}<DTPOSTED>20261201235959${sicrediZone}
<TRNAMT>${credit ? "83.34" : "-0.01"}<FITID>${id}<REFNUM>000901<MEMO>${memo}</STMTTRN>`;
const fixture = (rows: string, account = "000001234-0") => `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX><SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><FI><ORG>Sicredi<FID>748</FI></SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><STMTRS>
<CURDEF>BRL<BANKACCTFROM><BANKID>748<ACCTID>${account}<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20261201000000${sicrediZone}<DTEND>20261205235959${sicrediZone}
${rows}</BANKTRANLIST><LEDGERBAL><BALAMT>0.00<DTASOF>20261205</LEDGERBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
const utf8 = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
const windows1252 = (text: string) => Uint8Array.from(text, (char) => char === "–" ? 150 : char.charCodeAt(0)).buffer;
const fileOf = (name: string, text: string) => {
  const bytes = utf8(text);
  return Object.assign(new File([bytes], name), { arrayBuffer: async () => bytes });
};

it("lê UTF-8 real e Windows-1252 com o mesmo cabeçalho SGML, conservando acentos, datas e centavos", () => {
  const content = fixture(entry("000000001") + entry("000000002", false).replace(sicrediZone, timezone("+11:AET")));
  const expected = parseSicrediOfx(utf8(content));
  expect(parseSicrediOfx(windows1252(content))).toEqual(expected);
  expect(expected).toMatchObject({ account: "000001234-0", startOn: "2026-12-01", endOn: "2026-12-05", entries: [
    { fitid: "000000001", cents: 8334, memo: "Crédito de operação – São João", postedOn: "2026-12-01", reference: "000901" },
    { fitid: "000000002", cents: -1, postedOn: "2026-12-01" },
  ] });
});

it("processa nove contas e 988 lançamentos sintéticos sem fundir FITIDs coincidentes", () => {
  const batch = Array.from({ length: 9 }, (_, index) => parseSicrediOfx(utf8(fixture(
    Array.from({ length: index === 8 ? 108 : 110 }, (_, seq) =>
      entry(String(seq).padStart(5, "0"), seq < (index === 8 ? 60 : 59))).join("\n"), `TESTE-OFX-0${index}`,
  ))));
  expect(new Set(batch.map(({ account }) => account)).size).toBe(9);
  expect(batch.flatMap(({ entries }) => entries).filter(({ cents }) => cents > 0)).toHaveLength(532);
  expect(batch.flatMap(({ entries }) => entries).filter(({ cents }) => cents < 0)).toHaveLength(456);
  expect(batch.every(({ entries }) => entries[0].fitid === "00000")).toBe(true);
});

it.each([
  ["vazio", "", /vazio/],
  ["sem lançamentos", fixture(""), /não contém/],
  ["sem FITID", fixture(entry("x").replace("<FITID>x", "")), /sem FITID/],
  ["moeda incorreta", fixture(entry("01")).replace("<CURDEF>BRL", "<CURDEF>USD"), /Sicredi em BRL/],
  ["versão incorreta", fixture(entry("01")).replace("VERSION:102", "VERSION:103"), /incompatível/],
  ["débito positivo", fixture(entry("01", false)).replace("-0.01", "0.01"), /inválidos/],
  ["fração de centavo", fixture(entry("01")).replace("83.34", "83.341"), /inválidos/],
  ["data inválida", fixture(entry("01")).replace("20261201235959", "20260230235959"), /inválidos/],
  ["truncado", fixture(entry("01")).replace("</BANKTRANLIST>", ""), /inválidos/],
] as const)("recusa OFX %s", (_label, content, message) => {
  expect(() => parseSicrediOfx(utf8(content))).toThrow(message);
});

it("associa várias contas no primeiro lote, reconhece o vínculo após recarregar e classifica um débito", async () => {
  const companies = [
    { scope: "code:71", company: "Cooperativa Teste", code: "71" },
    { scope: "code:72", company: "Cooperativa Teste", code: "72" },
  ];
  const accountIds = ["uuid-a", "uuid-b"];
  let persisted = false;
  let nonGrain = false;
  let identityChanged = false;
  const saved: { id: string; company: string; account: string; postedOn: string; memo: string; reference: null; fitid: string; cents: number; review: null; startOn: string; endOn: string; importedAt: string } = {
    id: "linha-a", company: companies[0].company, account: "•••• 34-0", postedOn: "2026-12-01",
    memo: "Tarifa sintética", reference: null, fitid: "00002", cents: -1, review: null, startOn: "2026-12-01", endOn: "2026-12-05", importedAt: "2026-12-07T12:00:00Z",
  };
  api.context.mockImplementation(async (accounts: string[] = []) => ({
    accounts: persisted ? accountIds.map((id, index) => ({
      id, ...companies[index], masked: saved.account, associationReview: index === 0 && identityChanged ? "changed" : null,
    })) : [],
    companies, matches: accounts.map((_, i) => persisted ? accountIds[i] : null),
  }));
  api.list.mockImplementation(async () => ({ rows: persisted ? [{ ...saved, nonGrain }] : [], total: persisted ? 1 : 0 }));
  api.persist.mockImplementation(async (statements: OfxStatement[]) => {
    expect(statements).toHaveLength(3);
    expect(statements).toMatchObject([
      { account: "000001234-0", scope: "code:71" },
      { account: "000999234-0", scope: "code:72" },
      { account: "000001234-0", scope: "code:71" },
    ]);
    expect(JSON.stringify(statements)).not.toMatch(/\.ofx/);
    const duplicates = persisted ? 3 : 0;
    persisted = true;
    return { new: 3 - duplicates, duplicates, review: 0 };
  });
  api.classify.mockImplementation(async (_id, flag) => { nonGrain = flag; });

  function selectFiles() {
    fireEvent.click(screen.getByRole("button", { name: "Importar OFX" }));
    fireEvent.change(screen.getByLabelText("Arquivos OFX"), { target: { files: [
      fileOf("primeiro.ofx", fixture(entry("00001"), "000001234-0")),
      fileOf("segundo.ofx", fixture(entry("00002", false), "000999234-0")),
      fileOf("mesma-conta.ofx", fixture(entry("00003"), "000001234-0")),
    ] } });
  }
  const first = render(<BankStatement />);
  selectFiles();
  const dialog = await screen.findByRole("dialog");
  for (const [groupLabel, names, code] of [
    [/Conta Sicredi.*34-0, arquivos 1, 3/, ["primeiro.ofx", "mesma-conta.ofx"], "71"],
    [/Conta Sicredi.*34-0, arquivos 2/, ["segundo.ofx"], "72"],
  ] as const) {
    const group = await within(dialog).findByRole("region", { name: groupLabel });
    for (const name of names) expect(within(group).getByText(name)).toBeVisible();
    const selector = within(group).getByRole("button", { name: /Cooperativa para a conta.*34-0/ });
    fireEvent.click(selector);
    const search = await screen.findByRole("textbox", { name: /Pesquisar cooperativa/ });
    fireEvent.change(search, { target: { value: code } });
    fireEvent.click(await screen.findByRole("checkbox", { name: /Cooperativa Teste/ }));
  }
  fireEvent.click(within(dialog).getByRole("button", { name: "Registrar importação" }));
  await screen.findByText("Tarifa sintética");
  expect(screen.getByText("01/12/2026")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Marcar fora de grãos" }));
  await screen.findByText("Fora de grãos", { selector: "div" });
  first.unmount();

  const reload = render(<BankStatement />);
  await screen.findByText("Tarifa sintética");
  selectFiles();
  const submit = await screen.findByRole("button", { name: "Registrar importação" });
  await waitFor(() => expect(submit).toBeEnabled());
  expect(screen.queryByRole("button", { name: /Cooperativa para a conta/ })).not.toBeInTheDocument();
  fireEvent.click(submit);
  await screen.findByText(/0 novos · 3 já registrados/);
  expect(api.classify).toHaveBeenCalledWith("linha-a", true);
  reload.unmount();

  identityChanged = true;
  render(<BankStatement />);
  await screen.findByText(/Vínculos de contas para revisão/);
  selectFiles();
  const blocked = await screen.findByRole("dialog");
  expect(await within(blocked).findByText(/cooperativa passou a ter código/)).toBeVisible();
  expect(within(blocked).getByRole("button", { name: "Registrar importação" })).toBeDisabled();
  expect(within(blocked).queryByRole("button", { name: /Cooperativa para a conta/ })).not.toBeInTheDocument();
});
