// Patient document registry. The practice's previous site linked 33 PDFs that
// All returned 404 from the old vendor's CDN; this registry replaces them.
// Rule: a document renders as a download link ONLY when `file` points to a
// Real PDF in /public/documents. Until the practice supplies the current
// Version, `file` stays null and the UI offers the staffed text line and
// Front desk instead of a dead link. Never fake a file path.

import type { Bi } from "@/domains/practice/types";

export type DocCategory = "new-patient" | "procedure-prep" | "disease-info";

export interface PracticeDocument {
  id: string;
  category: DocCategory;
  label: Bi;
  /** Path under /public, e.g. "/documents/new-patient-registration.pdf". */
  file: string | null;
}

/** A document the practice has not supplied a PDF for yet. One with a real file is written out in full. */
function pendingDocument(id: string, category: DocCategory, label: Bi): PracticeDocument {
  return { id, category, label, file: null };
}

export const documents: PracticeDocument[] = [
  // New-patient forms (printable). The online hushforms packet is live and is
  // The primary path; these mirror the old printable set. Registration and
  // Privacy notices are covered by the online packet — only record-release
  // Forms remain as printable slots until PDFs are supplied.
  pendingDocument("record-release-to-wcgi", "new-patient", {
    en: "Medical Record Release to WCGI",
    es: "Autorización para enviar expedientes médicos a WCGI",
    vi: "Ủy quyền gửi hồ sơ bệnh án đến WCGI",
    ko: "WCGI로의 의무 기록 제공 동의서",
    ar: "تفويض إرسال السجلات الطبية إلى WCGI",
  }),
  pendingDocument("record-release-from-wcgi", "new-patient", {
    en: "Medical Record Release from WCGI",
    es: "Autorización para solicitar expedientes médicos de WCGI",
    vi: "Ủy quyền yêu cầu hồ sơ bệnh án từ WCGI",
    ko: "WCGI로부터의 의무 기록 발급 동의서",
    ar: "تفويض طلب السجلات الطبية من WCGI",
  }),

  // Procedure preparation instructions — the practice's CURRENT handout set
  // (Juliet's 2026-07-07 email, confirmed current; replaces the old site's
  // Stale list of MoviPrep/OsmoPrep/Prepopik/Suprep/Magnesium Citrate).
  // Every one of these is readable on-site at /procedure-prep/<slug>
  // (see lib/content/preps); `file` remains the slot for a clean per-doc
  // Printable PDF if the practice supplies one.
  pendingDocument("prep-clenpiq-split-dose", "procedure-prep", {
    en: "Clenpiq Split-Dose Prep",
    es: "Preparación Clenpiq en dosis dividida",
    vi: "Chuẩn bị Clenpiq liều chia đôi",
    ko: "Clenpiq 분할 복용 준비법",
    ar: "تحضير Clenpiq بجرعة مقسمة",
  }),
  pendingDocument("prep-clenpiq", "procedure-prep", {
    en: "Clenpiq Prep",
    es: "Preparación Clenpiq",
    vi: "Chuẩn bị Clenpiq",
    ko: "Clenpiq 준비법",
    ar: "تحضير Clenpiq",
  }),
  pendingDocument("prep-sutab", "procedure-prep", {
    en: "Sutab Prep",
    es: "Preparación Sutab",
    vi: "Chuẩn bị Sutab",
    ko: "Sutab 준비법",
    ar: "تحضير Sutab",
  }),
  pendingDocument("prep-colonoscopy-miralax", "procedure-prep", {
    en: "Colonoscopy Prep (MiraLAX)",
    es: "Preparación para colonoscopia (MiraLAX)",
    vi: "Chuẩn bị nội soi đại tràng (MiraLAX)",
    ko: "대장 내시경 준비법(MiraLAX)",
    ar: "تحضير تنظير القولون (MiraLAX)",
  }),
  pendingDocument("prep-colonoscopy-miralax-split-dose", "procedure-prep", {
    en: "Colonoscopy Split-Dose Prep (MiraLAX)",
    es: "Preparación para colonoscopia en dosis dividida (MiraLAX)",
    vi: "Chuẩn bị nội soi đại tràng liều chia đôi (MiraLAX)",
    ko: "대장 내시경 분할 복용 준비법(MiraLAX)",
    ar: "تحضير تنظير القولون بجرعة مقسمة (MiraLAX)",
  }),
  pendingDocument("prep-golytely", "procedure-prep", {
    en: "Golytely Prep",
    es: "Preparación Golytely",
    vi: "Chuẩn bị Golytely",
    ko: "Golytely 준비법",
    ar: "تحضير Golytely",
  }),
  pendingDocument("prep-golytely-split-dose", "procedure-prep", {
    en: "Golytely Split-Dose Prep",
    es: "Preparación Golytely en dosis dividida",
    vi: "Chuẩn bị Golytely liều chia đôi",
    ko: "Golytely 분할 복용 준비법",
    ar: "تحضير Golytely بجرعة مقسمة",
  }),
  pendingDocument("prep-egd", "procedure-prep", {
    en: "EGD (Upper Endoscopy) Prep",
    es: "Preparación para EGD (endoscopia superior)",
    vi: "Chuẩn bị EGD (nội soi đường tiêu hóa trên)",
    ko: "EGD(상부 위장관 내시경) 준비법",
    ar: "تحضير EGD (تنظير الجهاز الهضمي العلوي)",
  }),
  pendingDocument("prep-bravo", "procedure-prep", {
    en: "Bravo Prep",
    es: "Preparación Bravo",
    vi: "Chuẩn bị Bravo",
    ko: "Bravo 준비법",
    ar: "تحضير Bravo",
  }),
  pendingDocument("prep-halo", "procedure-prep", {
    en: "Halo Prep",
    es: "Preparación Halo",
    vi: "Chuẩn bị Halo",
    ko: "Halo 준비법",
    ar: "تحضير Halo",
  }),
  pendingDocument("prep-endocapsule", "procedure-prep", {
    en: "Endocapsule Study Prep",
    es: "Preparación para el estudio de endocápsula",
    vi: "Chuẩn bị nghiên cứu Endocapsule",
    ko: "Endocapsule 검사 준비법",
    ar: "تحضير دراسة Endocapsule",
  }),
  pendingDocument("prep-sigmoidoscopy", "procedure-prep", {
    en: "Sigmoidoscopy Prep",
    es: "Preparación para sigmoidoscopia",
    vi: "Chuẩn bị nội soi đại tràng sigma",
    ko: "에스결장 내시경 준비법",
    ar: "تحضير تنظير القولون السيني",
  }),
  pendingDocument("prep-anti-reflux-diet", "procedure-prep", {
    en: "Anti-Reflux Diet Guidelines",
    es: "Guías de dieta antirreflujo",
    vi: "Hướng dẫn chế độ ăn chống trào ngược",
    ko: "역류 방지 식이 지침",
    ar: "إرشادات النظام الغذائي المضاد للارتجاع",
  }),

  // Disease information sheets.
  pendingDocument("info-abdominal-pain", "disease-info", {
    en: "Abdominal Pain",
    es: "Dolor abdominal",
    vi: "Đau bụng",
    ko: "복통",
    ar: "ألم البطن",
  }),
  pendingDocument("info-barretts-esophagus", "disease-info", {
    en: "Barrett's Esophagus",
    es: "Esófago de Barrett",
    vi: "Thực quản Barrett",
    ko: "바렛 식도",
    ar: "مريء باريت",
  }),
  pendingDocument("info-colorectal-cancer", "disease-info", {
    en: "Colorectal Cancer",
    es: "Cáncer colorrectal",
    vi: "Ung thư đại trực tràng",
    ko: "대장암",
    ar: "سرطان القولون والمستقيم",
  }),
  pendingDocument("info-constipation", "disease-info", {
    en: "Constipation",
    es: "Estreñimiento",
    vi: "Táo bón",
    ko: "변비",
    ar: "الإمساك",
  }),
  pendingDocument("info-crohns-disease", "disease-info", {
    en: "Crohn's Disease",
    es: "Enfermedad de Crohn",
    vi: "Bệnh Crohn",
    ko: "크론병",
    ar: "داء كرون",
  }),
  pendingDocument("info-diverticular-disease", "disease-info", {
    en: "Diverticular Disease",
    es: "Enfermedad diverticular",
    vi: "Bệnh túi thừa",
    ko: "게실 질환",
    ar: "داء الرتوج",
  }),
  pendingDocument("info-food-allergy", "disease-info", {
    en: "Food Allergy / Intolerance",
    es: "Alergia e intolerancia alimentaria",
    vi: "Dị ứng / không dung nạp thực phẩm",
    ko: "식품 알레르기/불내증",
    ar: "حساسية الطعام / عدم تحمل الطعام",
  }),
  pendingDocument("info-gallstones", "disease-info", {
    en: "Gallstones",
    es: "Cálculos biliares",
    vi: "Sỏi mật",
    ko: "담석",
    ar: "حصوات المرارة",
  }),
  pendingDocument("info-gerd", "disease-info", {
    en: "Gastroesophageal Reflux",
    es: "Reflujo gastroesofágico",
    vi: "Trào ngược dạ dày thực quản",
    ko: "위식도 역류",
    ar: "الارتجاع المعدي المريئي",
  }),
  pendingDocument("info-hemochromatosis", "disease-info", {
    en: "Hemochromatosis",
    es: "Hemocromatosis",
    vi: "Bệnh nhiễm sắc tố sắt mô (hemochromatosis)",
    ko: "혈색소증",
    ar: "داء ترسب الأصبغة الدموية",
  }),
  pendingDocument("info-ibd", "disease-info", {
    en: "Inflammatory Bowel Disease",
    es: "Enfermedad inflamatoria intestinal",
    vi: "Bệnh viêm ruột",
    ko: "염증성 장 질환",
    ar: "داء الأمعاء الالتهابي",
  }),
  pendingDocument("info-intestinal-gas", "disease-info", {
    en: "Intestinal Gas",
    es: "Gases intestinales",
    vi: "Đầy hơi đường ruột",
    ko: "장내 가스",
    ar: "غازات الأمعاء",
  }),
  pendingDocument("info-liver-disease", "disease-info", {
    en: "Liver Disease",
    es: "Enfermedad hepática",
    vi: "Bệnh gan",
    ko: "간 질환",
    ar: "أمراض الكبد",
  }),
  pendingDocument("info-rectal-disease", "disease-info", {
    en: "Rectal Disease",
    es: "Enfermedades rectales",
    vi: "Bệnh trực tràng",
    ko: "직장 질환",
    ar: "أمراض المستقيم",
  }),
  pendingDocument("info-ulcers", "disease-info", {
    en: "Ulcers",
    es: "Úlceras",
    vi: "Vết loét",
    ko: "궤양",
    ar: "القرح",
  }),
  pendingDocument("info-ulcerative-colitis", "disease-info", {
    en: "Ulcerative Colitis",
    es: "Colitis ulcerosa",
    vi: "Viêm loét đại tràng",
    ko: "궤양성 대장염",
    ar: "التهاب القولون التقرحي",
  }),
];

export function documentsByCategory(category: DocCategory): PracticeDocument[] {
  return documents.filter((d) => d.category === category);
}
