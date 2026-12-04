import { supabase } from "@/integrations/supabase/client";
import type { Allocation, Reconciliation } from "./session";

/** Conciliações confirmadas, salvas no Lovable Cloud (id do cliente = chave idempotente). */
export async function loadHistory(): Promise<Reconciliation[]> {
  const { data, error } = await supabase.from("grl019_conciliacoes")
    .select("id, confirmed_at, received_cents, allocations").order("confirmed_at");
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id, confirmedAt: row.confirmed_at, receivedCents: Number(row.received_cents),
    allocations: row.allocations as unknown as Allocation[],
  }));
}

export async function saveReconciliation(payment: Reconciliation) {
  const { error } = await supabase.from("grl019_conciliacoes").upsert({
    id: payment.id, confirmed_at: payment.confirmedAt, received_cents: payment.receivedCents,
    allocations: payment.allocations as never,
  }, { onConflict: "id", ignoreDuplicates: true });
  if (error) throw error;
}
