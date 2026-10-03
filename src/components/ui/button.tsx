"use client";
import * as React from "react";
import { useHydrated } from "../use-hydrated";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
const variants = cva("button", {
  variants: {
    variant: {
      default: "button-primary",
      outline: "button-outline",
      ghost: "button-ghost",
      destructive: "button-danger",
    },
    size: { default: "", sm: "button-sm", icon: "button-icon" },
  },
  defaultVariants: { variant: "default", size: "default" },
});
export function Button({
  className,
  variant,
  size,
  asChild = false,
  loading = false,
  children,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof variants> & { asChild?: boolean; loading?: boolean }) {
  const Comp = asChild ? Slot : "button";
  const ready = useHydrated();
  return (
    <Comp
      type="button"
      className={cn(variants({ variant, size }), className)}
      {...props}
      aria-busy={loading || undefined}
      disabled={asChild ? undefined : !ready || props.disabled || loading}
    >
      {asChild ? (
        children
      ) : (
        <>
          {loading && (
            <Loader2 size={16} className="button-spinner" aria-hidden="true" />
          )}
          {children}
        </>
      )}
    </Comp>
  );
}
