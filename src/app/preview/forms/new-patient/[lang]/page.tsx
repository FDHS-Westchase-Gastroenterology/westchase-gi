import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { isFormLocale } from "@/domains/practice/external-forms";
import { NewPatientPacketDemo } from "@/site/preview-forms/NewPatientPacketDemo";
import { PreviewFormShell } from "@/site/preview-forms/PreviewFormShell";
import { FORM_TITLES } from "@/site/preview-forms/titles";

interface PageProps {
  params: Promise<{ lang: string }>;
}

export async function generateMetadata({ params }: Readonly<PageProps>): Promise<Metadata> {
  const { lang } = await params;
  return isFormLocale(lang) ? { title: FORM_TITLES["new-patient"][lang] } : {};
}

export default async function NewPatientPreviewPage({ params }: Readonly<PageProps>) {
  const { lang } = await params;
  if (!isFormLocale(lang)) notFound();
  return (
    <PreviewFormShell lang={lang} workflow="new-patient">
      <NewPatientPacketDemo lang={lang} />
    </PreviewFormShell>
  );
}
