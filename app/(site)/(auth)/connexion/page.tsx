import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthFormWithNext, AuthShell } from "../shell";

export const metadata: Metadata = { title: "Connexion", robots: { index: false } };

export default function LoginPage({ searchParams }: PageProps<"/connexion">) {
  return (
    <AuthShell title="Connexion" subtitle="Retrouvez vos favoris et vos alertes de prix.">
      <Suspense fallback={<div className="h-64 animate-pulse rounded-lg bg-muted" />}>
        <AuthFormWithNext mode="login" searchParams={searchParams} />
      </Suspense>
    </AuthShell>
  );
}
