import * as React from "react";
import { cn } from "@/lib/utils";
import { fieldVariants, textareaSizes, type FieldSize } from "./field-styles";

type InputProps = Omit<React.ComponentProps<"input">, "size"> & { size?: FieldSize };

export function Input({ className, size = "default", ...props }: InputProps) {
  return <input data-slot="input" className={cn("flex", fieldVariants({ size }), className)} {...props} />;
}

type TextareaProps = React.ComponentProps<"textarea"> & { size?: FieldSize };

export function Textarea({ className, size = "default", rows = 3, ...props }: TextareaProps) {
  return (
    <textarea
      data-slot="textarea"
      rows={rows}
      className={cn(fieldVariants({ size: null }), textareaSizes[size], "block resize-y leading-relaxed", className)}
      {...props}
    />
  );
}

type CheckboxProps = Omit<React.ComponentProps<"input">, "type" | "size">;

/** Native checkbox with the brand tint; wrap it in a <label> with its text. */
export function Checkbox({ className, ...props }: CheckboxProps) {
  return (
    <input
      type="checkbox"
      data-slot="checkbox"
      className={cn("size-4 shrink-0 cursor-pointer accent-[var(--brand)] disabled:cursor-not-allowed disabled:opacity-50", className)}
      {...props}
    />
  );
}

export function Label({ className, ...props }: React.ComponentProps<"label">) {
  return <label className={cn("text-[13px] font-medium text-foreground/90", className)} {...props} />;
}

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
}: {
  label: string;
  hint?: string;
  error?: string;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error ? (
        <p className="text-xs text-loss">{error}</p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}
