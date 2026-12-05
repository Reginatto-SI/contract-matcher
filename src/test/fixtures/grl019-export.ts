import { brlFromUnits, unitsFromBrl } from "../../lib/grl019/money";
import type { Allocation, ContractSnapshot, Reconciliation } from "../../lib/grl019/session";

function snapshot(number: string, overrides: Partial<ContractSnapshot> = {}): ContractSnapshot {
  const companyCode = overrides.companyCode ?? "11";
  return {
    key: JSON.stringify(["code", companyCode, number]),
    contract: number, company: "Cooperativa Rio Claro (fictícia)", companyCode,
    identity: '["0007","",""]', currency: "BRL", negotiatedCents: 150_000,
    linkedContract: "0000981", trading: "Trading Serra Azul (fictícia)", ...overrides,
  };
}

function payment(id: string, time: string, allocations: Allocation[], reversedAt: string | null = null): Reconciliation {
  return { id, confirmedAt: time, receivedCents: allocations.reduce((sum, item) => sum + item.brlCents, 0), allocations, reversedAt };
}

const usd = snapshot("0000272", { currency: "USD", negotiatedCents: 20_000, linkedContract: "0000992" });
const partialUsd = unitsFromBrl(25_617, "USD", 5_123_456)!;
const remainingUsd = 200_000_000 - partialUsd;
const finalUsdBrl = brlFromUnits(remainingUsd, "USD", 4_987_654)!;

export const demoDate = new Date("2026-12-06T02:12:00Z");
export const demoHistory = [
  payment("DEMO-001", "2026-12-05T13:15:00Z", [
    { contract: snapshot("0000123"), brlCents: 100_000, units: 100_000, ptaxMicros: null },
    { contract: usd, brlCents: 25_617, units: partialUsd, ptaxMicros: 5_123_456 },
  ]),
  payment("DEMO-002", "2026-12-05T16:10:00Z", [
    { contract: usd, brlCents: finalUsdBrl, units: remainingUsd, ptaxMicros: 4_987_654 },
    { contract: snapshot("0000140", { negotiatedCents: 23_555 }), brlCents: 23_555, units: 23_555, ptaxMicros: null },
    { contract: snapshot("0000123"), brlCents: 50_000, units: 50_000, ptaxMicros: null },
  ]),
  payment("DEMO-003", "2026-12-05T17:30:00Z", [
    { contract: snapshot("0000123", { company: "Cooperativa Campo Novo (fictícia)", companyCode: "22",
      trading: "Trading Horizonte (fictícia)", identity: '["","","CÉLIA MARQUES (FICTÍCIA)"]' }),
      brlCents: 11_009, units: 11_009, ptaxMicros: null },
  ]),
  payment("DEMO-004", "2026-12-05T18:04:00Z", [
    { contract: snapshot("0000152", { trading: "Trading Horizonte (fictícia)" }), brlCents: 36_350, units: 36_350, ptaxMicros: null },
  ]),
  payment("DEMO-ESTORNADA", "2026-12-05T12:12:00Z", [
    { contract: snapshot("0000999"), brlCents: 99_000, units: 99_000, ptaxMicros: null },
  ], "2026-12-05T12:24:00Z"),
];
export const demoSelection = demoHistory.filter(({ reversedAt }) => !reversedAt).map(({ id }) => id);
