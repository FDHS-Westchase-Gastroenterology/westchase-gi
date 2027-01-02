import { cn } from "cn";
import type { ReactNode } from "react";

import { Button } from "@/design/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/design/ui/card";

export const AUTH_ALERT_CLASS =
  "rounded-[var(--radius)] bg-[var(--color-amber-soft)] px-4 py-3 text-sm font-bold text-[var(--color-ink)]";

export const AUTH_TEXT_ACTION_CLASS =
  "inline-flex min-h-11 items-center justify-center py-2 text-sm font-bold text-[var(--color-teal-ink)] underline underline-offset-2";

export function AuthAlert({
  className,
  children,
}: Readonly<{ className?: string; children: ReactNode }>) {
  return (
    <p role="alert" className={cn(AUTH_ALERT_CLASS, className)}>
      {children}
    </p>
  );
}

export function AuthSubmit({
  pending,
  disabled = false,
  pendingLabel,
  label,
}: Readonly<{ pending: boolean; disabled?: boolean; pendingLabel: string; label: string }>) {
  return (
    <Button
      type="submit"
      disabled={pending || disabled}
      className={cn(
        "min-h-11 w-full disabled:opacity-65",
        pending ? "disabled:cursor-wait" : "disabled:cursor-not-allowed",
      )}
    >
      {pending ? pendingLabel : label}
    </Button>
  );
}

export function AuthCard({
  title,
  description,
  children,
  footer,
}: Readonly<{
  title: string;
  description: string;
  children: ReactNode;
  footer?: ReactNode;
}>) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[var(--portal-canvas)] px-5 py-10">
      <div className="w-full max-w-3xl">
        <Card className="grid gap-0 rounded-[var(--radius-lg)] bg-white py-0 text-base leading-[1.55] shadow-[var(--shadow-card)] ring-0 sm:grid-cols-[0.85fr_1.4fr]">
          <div className="flex min-h-36 flex-col justify-between bg-[var(--color-navy)] px-7 py-7 text-[var(--color-on-dark)] sm:min-h-full sm:px-8 sm:py-9">
            <div>
              <p className="shimmer text-[1.15rem] leading-snug shimmer-color-amber shimmer-duration-2400 shimmer-once">
                Westchase Gastroenterology
              </p>
              <p className="mt-2 border-t border-[var(--color-line-dark)] pt-3 text-[0.76rem] font-bold tracking-[0.1em] text-[var(--color-on-dark-muted)] uppercase">
                Staff portal
              </p>
            </div>
            <span className="mt-8 hidden h-1 w-10 rounded-full bg-[var(--color-amber)] sm:block" />
          </div>
          <div className="px-7 pt-7 pb-8 sm:px-9 sm:pt-9 sm:pb-9">
            <CardHeader className="gap-0 px-0">
              <h1 className="font-body text-[1.55rem] leading-tight font-black tracking-[-0.025em] text-ink">
                {title}
              </h1>
              <CardDescription className="mt-1.5 text-[0.9rem] text-[var(--color-muted-ink)]">
                {description}
              </CardDescription>
            </CardHeader>
            <CardContent className="px-0">{children}</CardContent>
          </div>
        </Card>
        {footer !== undefined && footer !== null && footer !== false && footer !== "" ? (
          <div className="mt-5 text-center text-[0.85rem] text-[var(--color-muted-ink)]">
            {footer}
          </div>
        ) : null}
      </div>
    </main>
  );
}
