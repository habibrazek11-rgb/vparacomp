import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthFormWithNext, AuthShell } from "../shell";

export const metadata: Metadata = { title: "Créer un compte", robots: { index: false } };

export default function RegisterPage({ searchParams }: PageProps<"/inscription">) {
  return (
    <AuthShell title="Créer un compte" subtitle="Gratuit : suivez des produits et soyez alerté des baisses de prix.">
      <Suspense fallback={<div className="h-80 animate-pulse rounded-lg bg-muted" />}>
        <AuthFormWithNext mode="register" searchParams={searchParams} />
      </Suspense>
    </AuthShell>
  );
}
