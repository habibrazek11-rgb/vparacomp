"use client";

import { Loader2 } from "lucide-react";
import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions/admin";

type Variant = "default" | "outline" | "ghost" | "destructive" | "secondary";

/** Runs a (bound) server action, with optional confirmation, and reports the outcome. */
export function ActionButton({
  action,
  children,
  confirm,
  variant = "outline",
  size = "sm",
  className,
  title,
  disabled,
}: {
  action: () => Promise<ActionResult>;
  children: ReactNode;
  confirm?: string;
  variant?: Variant;
  size?: "sm" | "default" | "icon";
  className?: string;
  title?: string;
  disabled?: boolean;
}) {
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={className}
      disabled={pending || disabled}
      title={title}
      onClick={() => {
        if (confirm && !window.confirm(confirm)) return;
        start(async () => {
          const r = await action();
          if (r.ok) toast.success(r.message ?? "Enregistré");
          else toast.error(r.error);
        });
      }}
    >
      {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
      {children}
    </Button>
  );
}

/** Small inline form: move an offer to a product given by id, slug or URL. */
export function MoveOfferForm({
  action,
  label = "Déplacer",
  placeholder = "ID, slug ou URL du produit",
  inputClassName = "w-52",
}: {
  action: (target: string) => Promise<ActionResult>;
  label?: string;
  placeholder?: string;
  inputClassName?: string;
}) {
  const [target, setTarget] = useState("");
  const [pending, start] = useTransition();
  return (
    <form
      className="flex gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!target.trim()) return;
        start(async () => {
          const r = await action(target.trim());
          if (r.ok) {
            toast.success(r.message ?? "Offre déplacée");
            setTarget("");
          } else toast.error(r.error);
        });
      }}
    >
      <Input value={target} onChange={(e) => setTarget(e.target.value)} placeholder={placeholder} aria-label={placeholder} className={`h-8 text-xs ${inputClassName}`} />
      <Button type="submit" size="sm" variant="secondary" className="h-8" disabled={pending}>
        {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
        {label}
      </Button>
    </form>
  );
}
