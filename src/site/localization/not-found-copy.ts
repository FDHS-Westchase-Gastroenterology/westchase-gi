import type { Locale } from "@/domains/practice/site";

interface NotFoundCopy {
  readonly title: string;
  readonly body: string;
  readonly homeCta: string;
  readonly contactCta: string;
}

/**
 * The 404 page's copy, kept out of the dictionaries: its boundary is a Client
 * Component on every patient page, so what it imports is downloaded everywhere.
 */
export const notFoundCopy = {
  en: {
    title: "Page not found",
    body: "The page you're looking for doesn't exist or has moved. Try one of these instead:",
    homeCta: "Go to the homepage",
    contactCta: "Contact the office",
  },
  es: {
    title: "Página no encontrada",
    body: "La página que busca no existe o se ha movido. Pruebe una de estas opciones:",
    homeCta: "Ir a la página de inicio",
    contactCta: "Contactar a la oficina",
  },
  vi: {
    title: "Không tìm thấy trang",
    body: "Trang quý vị đang tìm không tồn tại hoặc đã được di chuyển. Quý vị hãy thử một trong các lựa chọn sau:",
    homeCta: "Về trang chủ",
    contactCta: "Liên hệ phòng khám",
  },
  ko: {
    title: "페이지를 찾을 수 없습니다",
    body: "찾으시는 페이지가 존재하지 않거나 이동되었습니다. 대신 아래 페이지를 이용해 보십시오:",
    homeCta: "홈페이지로 이동",
    contactCta: "오피스에 문의하기",
  },
  ar: {
    title: "الصفحة غير موجودة",
    body: "الصفحة التي تبحثون عنها غير موجودة أو تم نقلها. جرّبوا أحد هذه الخيارات بدلًا منها:",
    homeCta: "الانتقال إلى الصفحة الرئيسية",
    contactCta: "التواصل مع العيادة",
  },
} as const satisfies Record<Locale, NotFoundCopy>;
