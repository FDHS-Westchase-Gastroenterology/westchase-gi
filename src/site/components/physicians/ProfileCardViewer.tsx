"use client";

import Image, { getImageProps } from "next/image";
import { useEffect, useState, useSyncExternalStore } from "react";
import { preload } from "react-dom";

import { Download, Maximize, X, ZoomIn, ZoomOut } from "@/design/icons";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTrigger,
} from "@/design/ui/dialog";
import {
  ZoomPane,
  ZoomPaneFrame,
  ZoomPaneIn,
  ZoomPaneOut,
  ZoomPanePicture,
  ZoomPaneReset,
} from "@/design/ui/zoom-pane";
import { useMediaQuery } from "@/design/use-media-query";
import type { Dictionary } from "@/site/localization/i18n";

interface CardImage {
  src: string;
  width: number;
  height: number;
}

type CardStrings = Dictionary["physicians"]["card"] & { readonly close: string };

interface ProfileCardViewerProps {
  image: CardImage;
  /** Whose card this is (localized), e.g. "Dr. John Chang". */
  subject: string;
  t: CardStrings;
  className?: string;
}

const emptySubscribe = () => () => {};

/** Whether the viewer can open: false until React hydrates, and in a browser
 * too old for a native dialog (iOS < 15.4), which keeps the plain link. */
function useViewer() {
  return useSyncExternalStore(
    emptySubscribe,
    () => "HTMLDialogElement" in window,
    () => false,
  );
}

const FULL_SIZE = "64rem";
const TOP_BTN =
  "inline-flex flex-none items-center gap-[0.45rem] rounded-full bg-white/10 px-[0.8rem] py-[0.55rem] text-[0.88rem] font-bold text-[oklch(0.9_0.01_248)] transition-[background-color,color] duration-200 ease-out hover:bg-white/20 hover:text-white";
const TOOL_BTN =
  "inline-flex min-h-[2.6rem] min-w-[2.6rem] items-center justify-center rounded-full text-body transition-[background-color,color] duration-200 ease-out hover:bg-mint hover:text-ink";

/** Starts the full-size picture on its way, before the press that opens it. */
function warm({ src, width, height }: CardImage) {
  const { props } = getImageProps({ src, width, height, alt: "", sizes: FULL_SIZE });
  preload(props.src, {
    as: "image",
    ...(props.srcSet === undefined ? {} : { imageSrcSet: props.srcSet }),
    imageSizes: FULL_SIZE,
  });
}

function ProfileCardStatus({
  loaded,
  hinting,
  t,
}: Readonly<{ loaded: boolean; hinting: boolean; t: CardStrings }>) {
  const coarse = useMediaQuery("(pointer: coarse)");
  if (!loaded)
    return (
      <div className="pointer-events-none absolute inset-0" role="status">
        <span className="pc-progress" aria-hidden="true">
          <span />
        </span>
        <span className="pc-spinner" aria-hidden="true" />
        <span className="sr-only">{t.loading}</span>
      </div>
    );
  return hinting ? (
    <p className="pc-hint" aria-hidden="true">
      {coarse ? t.hintTouch : t.hintPointer}
    </p>
  ) : null;
}

/** The picture and its zoom cluster: −, live percentage (tap to reset), +. */
function ProfileCardStage({
  image,
  alt,
  loaded,
  onLoad,
  t,
}: Readonly<{
  image: CardImage;
  alt: string;
  loaded: boolean;
  onLoad: () => void;
  t: CardStrings;
}>) {
  // The gesture hint retires itself once the reader zooms, or after a beat.
  const [hinting, setHinting] = useState(true);
  useEffect(() => {
    if (!loaded || !hinting) return undefined;
    const timer = window.setTimeout(() => {
      setHinting(false);
    }, 6000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [loaded, hinting]);

  return (
    <ZoomPane
      className="relative min-h-0 flex-1 touch-none overscroll-contain"
      onPercentChange={() => {
        setHinting(false);
      }}
    >
      <ZoomPaneFrame aria-label={t.label} className="pc-frame">
        <ZoomPanePicture className="pc-picture">
          <Image
            src={image.src}
            alt={alt}
            width={image.width}
            height={image.height}
            sizes={FULL_SIZE}
            draggable={false}
            onLoad={onLoad}
            className={`h-full w-full object-contain transition-opacity duration-300 ${
              loaded ? "opacity-100" : "opacity-0"
            }`}
          />
        </ZoomPanePicture>
      </ZoomPaneFrame>

      <ProfileCardStatus loaded={loaded} hinting={hinting} t={t} />

      <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-[0.15rem] rounded-full bg-white p-[0.3rem] shadow-(--shadow-card)">
        <ZoomPaneOut aria-label={t.zoomOut} className={TOOL_BTN}>
          <ZoomOut className="h-4.5 w-4.5" />
        </ZoomPaneOut>
        <ZoomPaneReset
          aria-label={t.zoomReset}
          title={t.zoomReset}
          className={`${TOOL_BTN} px-2 text-[0.88rem] font-bold`}
        >
          {({ percent }) => <span className="min-w-12 text-center tabular-nums">{percent}%</span>}
        </ZoomPaneReset>
        <ZoomPaneIn aria-label={t.zoomIn} className={TOOL_BTN}>
          <ZoomIn className="h-4.5 w-4.5" />
        </ZoomPaneIn>
      </div>
    </ZoomPane>
  );
}

/**
 * The practice's official provider profile-card graphic, kept ON the page:
 * a real thumbnail in the profile itself, and a same-page full-screen
 * viewer with photo-app gestures — pinch, double-tap, mouse wheel, drag —
 * plus labeled zoom controls and a download of the byte-exact original.
 *
 * Until React hydrates, the thumbnail is a plain link to the original
 * graphic, so a tap always does something even on a slow connection.
 * The full-size image starts loading on hover/focus intent, and the
 * viewer shows an explicit loading state while it streams.
 */
export function ProfileCardViewer({
  image,
  subject,
  t,
  className = "",
}: Readonly<ProfileCardViewerProps>) {
  const viewer = useViewer();
  const [loaded, setLoaded] = useState(false);

  const landscape = image.width > image.height;
  const alt = `${t.label} — ${subject}`;

  const tileInner = (
    <>
      <span
        className={`relative flex-none overflow-hidden rounded-[5px] ring-1 ring-[var(--color-line)] ${
          landscape ? "w-24" : "w-14"
        }`}
      >
        <Image
          src={image.src}
          alt=""
          width={image.width}
          height={image.height}
          sizes="6rem"
          className="w-full transition-transform duration-500 [transition-timing-function:var(--ease-out-quint)] group-hover:scale-[1.05]"
        />
      </span>
      <span className="min-w-0">
        <span className="block text-[0.92rem] leading-snug font-extrabold text-[var(--color-ink)]">
          {t.label}
        </span>
        <span className="mt-1 flex items-center gap-1.5 text-[0.85rem] font-bold text-[var(--color-teal-ink)]">
          <Maximize className="h-3.5 w-3.5 flex-none" /> {t.hint}
        </span>
      </span>
    </>
  );
  const tileClass = `group flex w-full max-w-sm items-center gap-4 rounded-[var(--radius-lg)] border border-[var(--color-line)] bg-white p-3.5 text-start transition-[border-color,transform] duration-300 hover:-translate-y-0.5 hover:border-[var(--color-line-2)] ${className}`;

  if (!viewer)
    return (
      <a href={image.src} target="_blank" rel="noopener" className={tileClass}>
        {tileInner}
      </a>
    );

  return (
    <Dialog>
      <DialogTrigger
        onPointerEnter={() => {
          warm(image);
        }}
        onFocus={() => {
          warm(image);
        }}
        className={tileClass}
      >
        {tileInner}
      </DialogTrigger>
      <DialogBackdrop className="pc-dim" />
      {/* The whole screen on a phone; a large panel over the dimmed page from there up. */}
      <DialogContent
        aria-label={alt}
        initialFocus=".pc-frame"
        className="pc-shell h-dvh w-full sm:h-[92dvh] sm:w-[min(94vw,68rem)]"
      >
        <header className="flex items-center gap-2 bg-[oklch(0.26_0.04_248)] py-[0.6rem] pr-3 pl-4">
          <p className="min-w-0 flex-1 truncate text-[0.95rem] font-bold text-white">{subject}</p>
          <a href={image.src} download className={TOP_BTN} title={t.download}>
            <Download className="h-4.5 w-4.5 flex-none" />
            <span className="hidden sm:inline">{t.download}</span>
            <span className="sr-only sm:hidden">{t.download}</span>
          </a>
          <DialogClose aria-label={t.close} className={TOP_BTN}>
            <X className="h-4.5 w-4.5" />
          </DialogClose>
        </header>
        <ProfileCardStage
          image={image}
          alt={alt}
          loaded={loaded}
          onLoad={() => {
            setLoaded(true);
          }}
          t={t}
        />
      </DialogContent>
    </Dialog>
  );
}
