import { useId } from "react";

import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface SelectOption {
  label: string;
  value: string;
  disabled?: boolean;
}

const EMPTY_SELECT_VALUE = "__select_empty__";

export function SelectControl({
  value,
  options,
  onValueChange,
  className,
  ariaLabel,
  id,
  disabled = false,
  required = false,
}: {
  value: string;
  options: SelectOption[];
  onValueChange: (value: string) => void;
  className?: string;
  ariaLabel?: string;
  id?: string;
  disabled?: boolean;
  required?: boolean;
}) {
  return (
    <Select
      value={value === "" ? EMPTY_SELECT_VALUE : value}
      onValueChange={(nextValue) =>
        onValueChange(nextValue === EMPTY_SELECT_VALUE ? "" : nextValue)
      }
      disabled={disabled}
      required={required}
    >
      <SelectTrigger
        id={id}
        aria-label={ariaLabel}
        className={cn(
          "h-9 w-full bg-card text-sm text-foreground",
          className,
        )}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {options.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value === "" ? EMPTY_SELECT_VALUE : option.value}
            disabled={option.disabled}
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function SelectField({
  label,
  value,
  options,
  onValueChange,
  className,
  ariaLabel = label,
}: {
  label: string;
  value: string;
  options: SelectOption[];
  onValueChange: (value: string) => void;
  className?: string;
  ariaLabel?: string;
}) {
  const id = useId();
  return (
    <div className={cn("grid min-w-0 gap-1.5", className)}>
      <Label
        className="type-label text-muted-foreground"
        htmlFor={id}
      >
        {label}
      </Label>
      <SelectControl
        id={id}
        value={value}
        options={options}
        onValueChange={onValueChange}
        ariaLabel={ariaLabel}
      />
    </div>
  );
}

export function TextField({
  label,
  value,
  onChange,
  className,
  ariaLabel = label,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
  ariaLabel?: string;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <div className={cn("grid min-w-0 gap-1.5", className)}>
      <Label
        className="type-label text-muted-foreground"
        htmlFor={id}
      >
        {label}
      </Label>
      <Input
        className="h-9 bg-card text-sm text-foreground"
        id={id}
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
