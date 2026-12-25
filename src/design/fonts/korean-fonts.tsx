import { Noto_Sans_KR, Noto_Serif_KR } from "next/font/google";

// Unicode-range slices: the browser fetches only the font files a page uses.

const notoSansKr = Noto_Sans_KR({
  subsets: ["latin"],
  display: "swap",
  preload: false,
});

const notoSerifKr = Noto_Serif_KR({
  subsets: ["latin"],
  display: "swap",
  preload: false,
});

export function KoreanFonts() {
  return (
    <style href="fonts-ko" precedence="fonts">
      {`:root{--font-noto-sans-kr:${notoSansKr.style.fontFamily};--font-noto-serif-kr:${notoSerifKr.style.fontFamily}}`}
    </style>
  );
}
