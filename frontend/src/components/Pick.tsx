import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";

export type Opt = { value: string; label: string };

/** Labelled single-select over [{value,label}]; shows the chosen label (or placeholder). */
export function Pick({ label, value, onChange, options, testid, placeholder = "Select", className }: {
  label?: string; value: string; onChange: (v: string) => void; options: Opt[]; testid: string; placeholder?: string; className?: string;
}) {
  return (
    <div className={className ?? "space-y-1.5"}>
      {label ? <Label>{label}</Label> : null}
      <Select value={value} onValueChange={(v) => onChange(String(v ?? ""))}>
        <SelectTrigger className="w-full" data-testid={testid}>
          <SelectValue>{options.find((o) => o.value === value)?.label ?? placeholder}</SelectValue>
        </SelectTrigger>
        <SelectContent>{options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}

export function Field({ label, value, onChange, testid, type = "text", placeholder }: {
  label: string; value: string | number; onChange: (v: string) => void; testid: string; type?: string; placeholder?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <Input type={type} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} data-testid={testid} />
    </div>
  );
}
