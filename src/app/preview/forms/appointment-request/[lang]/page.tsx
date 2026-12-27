import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { isFormLocale } from "@/domains/practice/external-forms";
import { nursePractitioners, physicians } from "@/domains/practice/providers";
import { AppointmentRequestDemo } from "@/site/preview-forms/AppointmentRequestDemo";
import { PreviewFormShell } from "@/site/preview-forms/PreviewFormShell";
import { FORM_TITLES } from "@/site/preview-forms/titles";

interface PageProps {
  params: Promise<{ lang: string }>;
}

const providers = [...physicians, ...nursePractitioners.individuals].map(
  ({ name, credentials }) => `${name}, ${credentials}`,
);

export async function generateMetadata({ params }: Readonly<PageProps>): Promise<Metadata> {
  const { lang } = await params;
  return isFormLocale(lang) ? { title: FORM_TITLES["appointment-request"][lang] } : {};
}

export default async function AppointmentRequestPreviewPage({ params }: Readonly<PageProps>) {
  const { lang } = await params;
  if (!isFormLocale(lang)) notFound();
  return (
    <PreviewFormShell lang={lang} workflow="appointment-request">
      <AppointmentRequestDemo lang={lang} providers={providers} />
    </PreviewFormShell>
  );
}
