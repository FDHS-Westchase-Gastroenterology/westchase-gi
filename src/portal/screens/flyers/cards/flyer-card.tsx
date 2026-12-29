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
   preview of the printed sheet, what it opens, then Print and a Download
   menu for each held asset plus a .zip when all three exist, along the
   card's lower edge where they are always in view. */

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
      className="wgi-flyer-menu-item"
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
                <span className="wgi-flyer-menu-text">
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
              <span className="wgi-flyer-menu-text">All three, as one .zip</span>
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
      <div className="wgi-flyer-preview" aria-hidden="true">
        <div className="wgi-flyer-paper">
          <span className="wgi-flyer-mark">W</span>
          <p className="wgi-flyer-ask">{flyer.askEn}</p>
          {code === null ? (
            <span className="wgi-flyer-code wgi-flyer-code-missing" />
          ) : (
            // Keep the protected asset request in the authenticated browser.
            <Image
              className="wgi-flyer-code"
              src={assetUrl(code)}
              alt=""
              width={66}
              height={66}
              unoptimized
            />
          )}
          <p className="wgi-flyer-scan">Scan with your phone camera</p>
        </div>
      </div>
      <div className="wgi-flyer-info">
        <h2 id={titleId} className="wgi-flyer-title">
          {flyer.title}
        </h2>
        {flyer.credentials !== null && flyer.credentials !== "" ? (
          <p className="wgi-flyer-credentials">{flyer.credentials}</p>
        ) : null}
        <p className="wgi-flyer-description">{flyer.description}</p>
      </div>
      <div
        className="wgi-flyer-actions"
        role="group"
        aria-label={`${flyer.title}: print or download`}
      >
        {code === null ? null : (
          <FlyerPrintButton
            type="button"
            variant="outline"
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
