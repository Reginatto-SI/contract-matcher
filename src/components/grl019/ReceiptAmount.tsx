import type { Ref } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { amountDraftCaret, formatAmountDraft, normalizeAmountText } from "@/lib/grl019/money";

export function ReceiptAmount({ id, label, value, onChange, inputRef, error, disabled }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  inputRef?: Ref<HTMLInputElement>;
  error?: string;
  disabled?: boolean;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} ref={inputRef} inputMode="decimal" placeholder="R$ 0,00" value={value} disabled={disabled}
        aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
        onBlur={() => onChange(normalizeAmountText(value.endsWith(",") ? value.slice(0, -1) : value))}
        onChange={(event) => {
          const input = event.currentTarget;
          const original = input.value;
          const position = input.selectionStart ?? original.length;
          const typedDot = position > 0 && original[position - 1] === "." &&
            ((event.nativeEvent as InputEvent).data === "." || original === value.slice(0, position - 1) + "." + value.slice(position - 1));
          const draft = typedDot ? original.slice(0, position - 1) + "," + original.slice(position) : original;
          const formatted = formatAmountDraft(draft, value);
          if (formatted !== original) {
            const caret = amountDraftCaret(draft, formatted, position);
            input.value = formatted;
            input.setSelectionRange(caret, caret);
          }
          onChange(formatted);
        }}
        onPaste={(event) => {
          const input = event.currentTarget;
          const start = input.selectionStart ?? 0;
          const end = input.selectionEnd ?? input.value.length;
          const pasted = event.clipboardData.getData("text");
          if (start !== 0 || end !== input.value.length) {
            if (!/^[\d,]+$/.test(pasted)) event.preventDefault();
            return;
          }
          event.preventDefault();
          const formatted = normalizeAmountText(pasted);
          input.value = formatted;
          input.setSelectionRange(formatted.length, formatted.length);
          onChange(formatted);
        }} />
      {error && <p id={`${id}-error`} className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
