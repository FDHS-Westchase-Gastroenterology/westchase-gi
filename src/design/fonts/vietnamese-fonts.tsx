import { Aleo, Be_Vietnam_Pro } from "next/font/google";

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "700", "900"],
  display: "swap",
  preload: false,
});

const aleo = Aleo({
  subsets: ["latin", "vietnamese"],
  weight: "400",
  display: "swap",
  preload: false,
});

export function VietnameseFonts() {
  return (
    <style href="fonts-vi" precedence="fonts">
      {`:root{--font-be-vietnam:${beVietnamPro.style.fontFamily};--font-aleo:${aleo.style.fontFamily}}`}
    </style>
  );
}
