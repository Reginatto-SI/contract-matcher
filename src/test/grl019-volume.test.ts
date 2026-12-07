import { expect, it } from "vitest";
import { civilDate, civilInCuiaba, displayVolume, indexActiveParcels, volumeSummary } from "@/lib/grl019/volume";
import type { Allocation, ContractSnapshot } from "@/lib/grl019/session";

const terms = { weightKg: "600", sackPrice: "100", product: "Milho", issuedOn: "2026-10-17",
  dueOn: "2026-12-15", erpPaidOn: "2026-12-06" };
const brl = { key: "01", currency: "BRL" } as ContractSnapshot;

it("exibe nove sacas conciliadas, uma saca de saldo e uma previsão coerente", () => {
  const partial = volumeSummary(terms, 100000, "BRL", [], 90000, 100000);
  expect(displayVolume(partial.draft)).toBe("0,540 t");
  expect(displayVolume(partial.draft, "sc")).toBe("9,000 sc");
  const item: Allocation = {
    contract: brl, units: 90000, brlCents: 90000, ptaxMicros: null, terms, receivedOn: "2026-12-04",
    volume: { version: 1, kg: partial.draft, balanceKg: null, issue: null },
  };
  const next = volumeSummary(terms, 100000, "BRL", [item], 10000, 10000);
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
  const partial = volumeSummary(basis, 1667, "BRL", [], 1666, 1667);
  const item: Allocation = { contract: brl, units: 1666, brlCents: 1666, ptaxMicros: null, terms: basis,
    volume: { version: 1, kg: partial.draft, balanceKg: null, issue: null } };
  const final = volumeSummary(basis, 1667, "BRL", [item], 1, 1).draft!;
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
