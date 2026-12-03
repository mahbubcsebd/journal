import { cva, type VariantProps } from "class-variance-authority";

// One look for every form control (Input, Textarea, Combobox trigger) so a
// text box and a picker side by side always match in height, radius, border
// and focus ring. Sizes:
//   sm      – toolbars, filters, inline editors, compact desk forms (36px)
//   default – regular forms (40px)
//   lg      – auth screens (44px)
export const fieldVariants = cva(
  [
    "w-full min-w-0 rounded-lg border border-input bg-card text-foreground shadow-xs outline-none",
    "transition-[border-color,box-shadow,background-color]",
    "placeholder:text-muted-foreground/70",
    "focus-visible:border-ring focus-visible:ring-4 focus-visible:ring-ring/15 focus-visible:outline-none",
    "disabled:cursor-not-allowed disabled:opacity-50",
    "aria-invalid:border-loss aria-invalid:ring-loss/15",
  ],
  {
    variants: {
      size: {
        sm: "h-9 px-2.5 text-[13px]",
        default: "h-10 px-3 text-sm",
        lg: "h-11 px-3.5 text-[15px]",
      },
    },
    defaultVariants: { size: "default" },
  },
);

export type FieldSize = NonNullable<VariantProps<typeof fieldVariants>["size"]>;

/** Textarea: same skin, height comes from rows. */
export const textareaSizes: Record<FieldSize, string> = {
  sm: "px-2.5 py-1.5 text-[13px]",
  default: "px-3 py-2 text-sm",
  lg: "px-3.5 py-2.5 text-[15px]",
};
