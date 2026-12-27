import { Noto_Naskh_Arabic, Noto_Sans_Arabic } from "next/font/google";

const notoSansArabic = Noto_Sans_Arabic({
  subsets: ["arabic"],
  display: "swap",
  preload: false,
});

const notoNaskhArabic = Noto_Naskh_Arabic({
  subsets: ["arabic"],
  display: "swap",
  preload: false,
});

export function ArabicFonts() {
  return (
    <style href="fonts-ar" precedence="fonts">
      {`:root{--font-noto-sans-ar:${notoSansArabic.style.fontFamily};--font-noto-naskh-ar:${notoNaskhArabic.style.fontFamily}}`}
    </style>
  );
}
