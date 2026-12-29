"use client";

import Image from "next/image";
import type { ReactNode } from "react";

import { Archive, ChevronDown, Download, Printer } from "@/design/icons";
import { Button } from "@/design/ui/button";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@/design/ui/menu";
import { FlyerPrintButton, useFlyerDownload } from "@/portal/screens/flyers/printing/flyer-output";
import {
  archiveUrl,
  assetUrl,
  flyerCodeFile,
  reviewFlyerArchiveName,
} from "@/portal/screens/flyers/review-flyers";
import type {
  FlyerFiles,
  ReviewAssetKind,
  ReviewFlyer,
} from "@/portal/screens/flyers/review-flyers";

/* One flyer on the Review flyers page (issue #357; Figma 516:9469, 516:9874):
   preview of the printed sheet, Print, and a Download menu for each held
   asset plus a .zip when all three exist. */

const KINDS = [
  { kind: "pdf", tag: "PDF", label: "Flyer PDF", use: "For printing at a print shop" },
  { kind: "svg", tag: "SVG", label: "SVG", use: "For a designer; scales to any size" },
  { kind: "png", tag: "PNG", label: "PNG", use: "For email, a slide, or social posts" },
] as const satisfies readonly {
  kind: ReviewAssetKind;
  tag: string;
  label: string;
  use: string;
}[];

function FlyerDownloadItem({
  href,
  filename,
  kind,
  message,
  children,
}: Readonly<{
  href: string;
  filename: string;
  kind: ReviewAssetKind | "zip";
  message: string;
  children: ReactNode;
}>) {
  const started = useFlyerDownload();
  return (
    <MenuItem
      render={
        <a href={href} download={filename}>
          {children}
        </a>
      }
      data-review-download={kind}
      onClick={(event) => {
        started(event, message);
      }}
    />
  );
}

function FlyerDownloadMenu({ flyer, files }: Readonly<{ flyer: ReviewFlyer; files: FlyerFiles }>) {
  const offered = KINDS.filter(({ kind }) => files[kind]);
  if (offered.length === 0) return null;

  return (
    <Menu>
      <MenuTrigger
        render={<Button type="button" variant="outline" className="wgi-flyer-download" />}
        aria-label={`Download ${flyer.title}`}
        data-testid={`review-flyer-download-${flyer.key}`}
      >
        <Download data-icon="inline-start" aria-hidden="true" />
        Download
        <ChevronDown data-icon="inline-end" aria-hidden="true" />
      </MenuTrigger>
      <MenuContent align="center" className="wgi-flyers-popover wgi-flyer-menu">
        <MenuGroup aria-label="Files">
          {offered.map(({ kind, tag, label, use }) => {
            const { filename } = flyer.assets[kind];
            return (
              <FlyerDownloadItem
                key={kind}
                href={assetUrl(filename, true)}
                filename={filename}
                kind={kind}
                message={`${label} download started for ${flyer.title}.`}
              >
                <span className="wgi-flyer-tag" data-kind={kind} aria-hidden="true">
                  {tag}
                </span>
                <span className="min-w-0">
                  <span className="sr-only">{tag}: </span>
                  {use}
                </span>
              </FlyerDownloadItem>
            );
          })}
        </MenuGroup>
        {offered.length === KINDS.length ? (
          <>
            <MenuSeparator />
            <FlyerDownloadItem
              href={archiveUrl(flyer.key)}
              filename={reviewFlyerArchiveName(flyer)}
              kind="zip"
              message={`The .zip of all three files started downloading for ${flyer.title}.`}
            >
              <span className="wgi-flyer-tag" data-kind="zip" aria-hidden="true">
                <Archive width={14} height={14} />
              </span>
              <span className="min-w-0">All three, as one .zip</span>
            </FlyerDownloadItem>
          </>
        ) : null}
      </MenuContent>
    </Menu>
  );
}

export function FlyerCard({ flyer, files }: Readonly<{ flyer: ReviewFlyer; files: FlyerFiles }>) {
  const code = flyerCodeFile(flyer, files);
  const titleId = `review-flyer-${flyer.key}-title`;

  return (
    <article className="wgi-flyer" data-review-target={flyer.key} aria-labelledby={titleId}>
      <div
        className="flex h-[11.125rem] items-end justify-center bg-navy-50 pt-[1.125rem]"
        aria-hidden="true"
      >
        <div className="flex h-40 w-[7.75rem] flex-col items-center gap-2 rounded-t-[6px] bg-white px-3 pt-3 text-center shadow-(--wgi-card-shadow)">
          <span className="grid size-4 flex-none place-items-center rounded-[4px] bg-navy-900 text-[9px] leading-none font-bold text-amber-300">
            W
          </span>
          <p className="text-[8px] leading-[1.25] font-bold text-wgi-name">{flyer.askEn}</p>
          {code === null ? (
            <span className="size-[66px] flex-none rounded-[4px] border border-dashed border-wgi-chip" />
          ) : (
            // Keep the protected asset request in the authenticated browser.
            <Image
              className="size-[66px] flex-none"
              src={assetUrl(code)}
              alt=""
              width={66}
              height={66}
              unoptimized
            />
          )}
          <p className="text-[6px] leading-[1.3] text-wgi-muted">Scan with your phone camera</p>
        </div>
      </div>
      <div className="flex flex-col gap-1 px-[1.125rem] pt-3.5 pb-4">
        <h2 id={titleId} className="text-[0.9375rem] leading-[1.3] font-bold text-wgi-name">
          {flyer.title}
        </h2>
        {flyer.credentials !== null && flyer.credentials !== "" ? (
          <p className="text-[0.8125rem] font-semibold text-wgi-name">{flyer.credentials}</p>
        ) : null}
        <p className="text-[0.8125rem] leading-[1.45] text-wgi-muted">{flyer.description}</p>
      </div>
      <div
        className="wgi-flyer-actions"
        role="group"
        aria-label={`${flyer.title}: print or download`}
      >
        {code === null ? null : (
          <FlyerPrintButton
            type="button"
            className="wgi-flyer-print"
            aria-label={`Print ${flyer.title}`}
            target={{ mark: flyer.key }}
            message={`Print dialog is opening for ${flyer.title}.`}
            data-testid={`review-flyer-print-${flyer.key}`}
          >
            <Printer data-icon="inline-start" aria-hidden="true" />
            Print
          </FlyerPrintButton>
        )}
        <FlyerDownloadMenu flyer={flyer} files={files} />
      </div>
    </article>
  );
}
