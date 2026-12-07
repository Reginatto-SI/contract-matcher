import { expect, it } from "vitest";
import { civilDate, civilInCuiaba, displayVolume, indexActiveParcels, volumeSummary } from "@/lib/grl019/volume";
import type { Allocation, ContractSnapshot } from "@/lib/grl019/session";

const terms = { weightKg: "600", sackPrice: "100", product: "Milho", issuedOn: "2026-10-17",
  dueOn: "2026-12-15", erpPaidOn: "2026-12-06" };
const brl = { key: "01", currency: "BRL" } as ContractSnapshot;

it("exibe nove sacas conciliadas, uma saca de saldo e uma previsão coerente", () => {
  const partial = volumeSummary(terms, 100000, "BRL", [], 90000);
  expect(displayVolume(partial.draft)).toBe("0,540 t");
  expect(displayVolume(partial.draft, "sc")).toBe("9,000 sc");
  const item: Allocation = {
    contract: brl, units: 90000, brlCents: 90000, ptaxMicros: null, terms, receivedOn: "2026-12-04",
    volume: { version: 1, kg: partial.draft, balanceKg: null, issue: null },
  };
  const next = volumeSummary(terms, 100000, "BRL", [item], 10000);
  expect(displayVolume(next.balance, "sc")).toBe("1,000 sc");
  expect(displayVolume(next.balance)).toBe("0,060 t");
  expect(displayVolume(next.draft)).toBe("0,060 t");
  expect(volumeSummary({ ...terms, sackPrice: "101" }, 100000, "BRL", [item]).issue).toBe("divergence");
  expect(volumeSummary({ ...terms, sackPrice: "200", weightKg: "300" }, 100000, "BRL", [item]).issue).toBe("changed");
  expect(volumeSummary(terms, 100000, "BRL", [{ ...item, terms: undefined, volume: undefined }]))
    .toMatchObject({ issue: "history", settled: null, balance: null });
});

it("fecha somente o resíduo comprovado na quitação e mantém as datas civis", () => {
  const basis = { ...terms, weightKg: "100", sackPrice: "10" };
  const partial = volumeSummary(basis, 1667, "BRL", [], 1666);
  const item: Allocation = { contract: brl, units: 1666, brlCents: 1666, ptaxMicros: null, terms: basis,
    volume: { version: 1, kg: partial.draft, balanceKg: null, issue: null } };
  const final = volumeSummary(basis, 1667, "BRL", [item], 1).draft!;
  expect(BigInt(final.numerator) * 25n).toBe(BigInt(final.denominator));
  expect(civilDate("17/10/2026")).toBe("2026-10-17");
  expect(civilDate("2026-02-30")).toBeNull();
  expect(civilDate(0, true)).toBe("1904-01-01");
  expect(civilDate(60)).toBeNull();
  expect(civilInCuiaba(new Date("2026-12-06T02:00:00Z"))).toBe("2026-12-05");

  const active = indexActiveParcels([
    { id: "histórico", confirmedAt: "2026-12-07T03:00:00Z", receivedCents: 1666, allocations: [item] },
    { id: "ativo", confirmedAt: "2026-12-06T02:00:00Z", receivedCents: 1666, allocations: [{ ...item, receivedOn: "2026-12-04" }] },
    { id: "estornado", confirmedAt: "2026-12-08T00:00:00Z", reversedAt: "2026-12-08T01:00:00Z",
      receivedCents: 1666, allocations: [{ ...item, receivedOn: "2026-12-05" }] },
  ]).get(brl.key);
  expect(active).toMatchObject({ lastReceipt: "2026-12-04", lastConfirmation: "2026-12-07T03:00:00Z" });
  expect(active?.allocations).toHaveLength(2);
});

it("limita somente o resíduo USD demonstrável e preserva as frações após estornos", () => {
  const basis = { ...terms, weightKg: "100", sackPrice: "10" };
  const usd = { ...brl, currency: "USD" as const };
  const quantity = (volume: NonNullable<Allocation["volume"]>["kg"], expected: bigint) => {
    expect(volume).not.toBeNull();
    expect(BigInt(volume!.numerator)).toBe(expected * BigInt(volume!.denominator));
  };
  const first = volumeSummary(basis, 1667, "USD", [], 16_668_000);
  quantity(first.draft, 100n);
  expect(first.adjusted).toBe(true);
  const a: Allocation = { contract: usd, units: 16_668_000, brlCents: 8334, ptaxMicros: 5_000_000, terms: basis,
    volume: { version: 2, kg: first.draft, balanceKg: null, issue: null } };
  const close = volumeSummary(basis, 1667, "USD", [a], 2000);
  quantity(close.draft, 0n);
  const b: Allocation = { ...a, units: 2000, brlCents: 1, volume: { version: 2, kg: close.draft, balanceKg: null, issue: null } };
  quantity(volumeSummary(basis, 1667, "USD", [a, b]).balance, 0n);
  quantity(volumeSummary(basis, 1667, "USD", [b]).balance, 100n);
  quantity(volumeSummary(basis, 1667, "USD", [b], 16_668_000).draft, 100n);
  quantity(volumeSummary(basis, 1667, "USD", [a]).balance, 0n);

  const denominator = first.draft!.denominator;
  const old = { ...a, volume: { ...a.volume!, version: 1 as const,
    kg: { numerator: (BigInt(denominator) * 12501n / 125n).toString(), denominator } } };
  expect(volumeSummary(basis, 1667, "USD", [old], 2000)).toMatchObject({ issue: "residual", balance: null, settled: null });
  expect(volumeSummary(basis, 1667, "USD", null)).toMatchObject({ issue: "identity", balance: null, settled: null, draft: null });
  expect(volumeSummary({ ...basis, weightKg: "99.98" }, 1666, "USD", [], 16_660_000).adjusted).toBe(true);
});
