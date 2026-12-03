"use client";

import { useId } from "react";

import { inputClass } from "./form-styles";
import { productColorHexSchema } from "@/lib/validation/products";

/**
 * A typed HEX value and the native picker, kept in step. Managers can paste a
 * code from a supplier sheet (with or without `#`) or pick visually; an invalid
 * entry is flagged inline and blocked again by the shared schema on save.
 */
export function ColorHexField({ name, value, disabled, onChange }: {
  name: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const parsed = productColorHexSchema.safeParse(value);

  return (
    <div className="min-w-0">
      <label htmlFor={id} className="text-sm font-semibold text-foreground">
        HEX value
      </label>
      <div className="mt-2 flex items-center gap-2">
        <input
          id={id}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-invalid={!parsed.success}
          aria-describedby={parsed.success ? undefined : `${id}-error`}
          placeholder="#9C6644"
          className={`${inputClass} min-w-0 aria-invalid:border-danger`}
        />
        <input
          type="color"
          value={parsed.success ? parsed.data.toLowerCase() : "#000000"}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          aria-label={`Visual colour picker for ${name || "unnamed colour"}`}
          className="h-11 w-12 shrink-0 cursor-pointer rounded-lg border border-border bg-background p-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        />
      </div>
      {!parsed.success && (
        <p id={`${id}-error`} className="mt-1 text-xs text-danger">
          {parsed.error.issues[0]?.message}
        </p>
      )}
    </div>
  );
}
