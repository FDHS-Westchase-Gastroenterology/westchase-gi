// English copy. Practice-authored passages (welcome, about, mission,
// Intros) are verbatim from the practice's published site, with only the
// Documented defect fixes applied (spelling, dead-link removal).

export const en = {
  locale: "en",
  meta: {
    home: {
      title: "Westchase Gastroenterology | Gastroenterologists in Tampa & Lutz, FL",
      description:
        "Westchase Gastroenterology provides comprehensive digestive care in Tampa and Lutz, FL. Board-certified gastroenterologists, colonoscopy and endoscopy, bilingual care. Call (813) 920-8882.",
    },
    about: {
      title: "About Us",
      description:
        "Learn about Westchase Gastroenterology: board-certified gastroenterologists serving Tampa Bay with comprehensive digestive care in Westchase and Lutz.",
    },
    services: {
      title: "Services",
      description:
        "Conditions we treat and procedures we perform: colonoscopy, upper endoscopy, ERCP, endoscopic ultrasound, liver elastography, hemorrhoid banding, and more in Tampa and Lutz, FL.",
    },
    physicians: {
      title: "Physicians",
      description:
        "Meet the physicians of Westchase Gastroenterology: John Chang, MD, FACG; Amir Awad, MD; and Alfredo Mendoza, MD, MS, with our nurse practitioners and staff.",
    },
    gallery: {
      title: "Office Gallery",
      description:
        "Take a look inside Westchase Gastroenterology's Tampa and Lutz offices, and find our contact details and hours.",
    },
    newPatients: {
      title: "New Patients",
      description:
        "Everything you need for your first visit to Westchase Gastroenterology: online new-patient forms, insurance information, and what to expect.",
    },
    procedurePrep: {
      title: "Procedure Preparation",
      description:
        "Step-by-step preparation instructions for colonoscopy, EGD, and other GI procedures at Westchase Gastroenterology — readable online and printable.",
    },
    resources: {
      title: "Patient Resources",
      description:
        "Trusted patient education resources and disease information from leading gastroenterology organizations, curated by Westchase Gastroenterology.",
    },
    contact: {
      title: "Contact Us",
      description:
        "Contact Westchase Gastroenterology: Tampa (813) 920-8882, text line (813) 564-0315. Offices at 11912 Sheldon Road, Tampa and 4695 Van Dyke Road, Lutz.",
    },
    appointment: {
      title: "Request an Appointment",
      description:
        "Request an appointment with Westchase Gastroenterology in Tampa or Lutz, FL. Our scheduling coordinator will contact you to confirm.",
    },
    blog: {
      title: "Blog",
      description:
        "Digestive health articles from Westchase Gastroenterology: colonoscopy, screening, nutrition, reflux, and everyday gut health.",
    },
    patientEducation: {
      title: "Patient Education",
      description:
        "Plain-language patient education from Westchase Gastroenterology: GI procedures like colonoscopy and endoscopy, and digestive conditions from GERD to Crohn's disease.",
    },
  },

  common: {
    skipToContent: "Skip to content",
    menu: "Menu",
    close: "Close",
    call: "Call",
    callUs: "Call (813) 920-8882",
    textUs: "Text (813) 564-0315",
    textLine: "Text line",
    textLineHuman: "A team member answers texts within 24 hours.",
    requestAppointment: "Request appointment",
    patientPortal: "Patient portal",
    languageLabel: "Language",
    languageChooser: {
      eyebrow: "Website language",
      title: "Choose your language",
      description:
        "Choose the language you would like to use on this website. You can change it anytime from the Language menu.",
      suggested: "Suggested",
      // i5-waiver 2026-07-28 common.languageChooser.continue: action label naming
      // The current locale, not an availability claim.
      continue: "Continue in English",
      // i5-waiver 2026-07-28 common.languageChooser.close: action label naming
      // The current locale, not an availability claim.
      close: "Close language chooser and continue in English",
    },
    getDirections: "Get directions",
    learnMore: "Learn more",
    banner: {
      headline: "We're accepting new patients!",
      body: "We are now part of Florida Digestive Health Specialists. Providing the highest quality gastroenterology care in the communities we serve.",
      cta: "Request appointment",
      dismiss: "Dismiss this notice",
    },
    nav: {
      home: "Home",
      about: "About",
      aboutUs: "About Us",
      services: "Services",
      physicians: "Physicians",
      gallery: "Office Gallery",
      newPatients: "New Patients",
      procedurePrep: "Procedure Preparation",
      resources: "Patient Resources",
      patientEducation: "Patient Education",
      blog: "Blog",
      contact: "Contact Us",
      appointment: "Request Appointment",
      // i5-waiver 2026-07-28 common.nav.formsEn: the external Hushforms packet
      // Really is English-only; the label says so honestly.
      formsEn: "Online New Patient Forms (English)",
      // i5-waiver 2026-07-28 common.nav.formsEs: the external Hushforms packet
      // Really is Spanish-only; the label says so honestly.
      formsEs: "Online New Patient Forms (Spanish)",
      printableForms: "Printable Forms",
    },
    hours: {
      heading: "Hours of Operation",
      subheading: "Our Regular Schedule",
      weekdays: "Monday – Friday",
      weekend: "Saturday – Sunday",
      closed: "Closed",
      confirmNote: "Please call our main phone, (813) 920-8882, to confirm availability.",
    },
    days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    contactCard: {
      phone: "Phone",
      fax: "Fax",
      email: "Email",
      text: "Text line",
      hoursLabel: "Office hours",
    },
    docs: {
      download: "Download PDF",
      pending: "Being updated",
      pendingExplainer:
        "This document is being updated. Text us and we'll send you the current version, or pick one up at the front desk.",
      requestByText: "Request by text",
      readOnline: "Read online",
      viewInstructions: "View instructions",
      printablePending: "Printable version on the way",
      newPatientHeading: "Printable new-patient forms",
      prepHeading: "Preparation instructions",
      diseaseHeading: "Disease information sheets",
    },
    footer: {
      locationsHeading: "Our Locations / Nuestras Oficinas",
      contactHeading: "Contact",
      exploreHeading: "Explore",
      patientsHeading: "For Patients",
      phoneNote:
        "Due to a high volume of calls, we may not always be able to answer your call immediately. For your convenience, you may also contact our office through our text line at (813) 564-0315. We appreciate your patience and look forward to assisting you.",
      emailNote:
        "If you are unable to reach our office by phone, feel free to send a request to our email",
      sisterClinic: "Our wellness partner:",
      copyright: "Westchase Gastroenterology. All rights reserved.",
      networkLine: "Part of Florida Digestive Health Specialists.",
      reviewHeading: "How was your visit?",
      reviewBody: "A one-minute review helps neighbors find trusted digestive care.",
      reviewGoogle: "Review us on Google",
      reviewFacebook: "Review us on Facebook",
      reviewMore: "All review options",
    },
    textBand: {
      heading: "Prefer to text?",
      body: "Send us a message at (813) 564-0315. A member of our team, not a bot, reads and answers texts within 24 hours.",
      cta: "Text (813) 564-0315",
    },
    maps: {
      heading: "Maps & Directions",
      lead: "Find us in Westchase and Lutz. Explore the map, or open turn-by-turn directions in your own maps app.",
      titles: {
        tampa: "Map to our Tampa office at 11912 Sheldon Road",
        lutz: "Map to our Lutz office at 4695 Van Dyke Road",
      },
    },
  },

  home: {
    heroKicker: "Board-certified digestive care in Tampa Bay",
    heroTitle: "Digestive health, in caring hands",
    heroLead:
      "Comprehensive gastroenterology in Westchase and Lutz: screening colonoscopies, advanced endoscopy, and liver care from physicians who take the time to listen.",
    heroPhoto: "The Westchase Gastroenterology team in our Tampa office",
    tiles: {
      heading: "How can we help today?",
      prep: { title: "Procedure Prep", sub: "Step-by-step instructions before your procedure" },
      forms: { title: "New Patient Forms", sub: "Complete your packet online before your visit" },
      physicians: { title: "Meet Our Physicians", sub: "Board-certified gastroenterologists" },
      directions: { title: "Maps & Directions", sub: "Two offices: Tampa and Lutz" },
    },
    welcomeHeading: "Welcome to Westchase Gastroenterology",
    welcome: [
      "At Westchase Gastroenterology, we are dedicated to providing exceptional digestive healthcare with compassion, expertise, and personalized attention. Proudly serving the Tampa Bay community for many years, our practice is conveniently located in Westchase and Lutz, offering comprehensive gastrointestinal care close to home.",
      "Our board-certified physicians specialize in Internal Medicine, and Gastroenterology. We diagnose and treat a full spectrum of digestive and liver conditions, from common gastrointestinal concerns to complex and advanced disorders. Our providers are highly experienced in advanced therapeutic endoscopy, endoscopic ultrasound, colorectal cancer prevention, and the management of acute and chronic diseases.",
      "We are committed to promoting digestive health through preventive care, early detection, and innovative treatment options. As strong advocates for colorectal cancer prevention, we offer screening colonoscopies at multiple convenient locations throughout the Tampa Bay area.",
      "At Westchase Gastroenterology, our goal is simple: to provide outstanding medical care while ensuring every patient feels heard, respected, and supported throughout their healthcare journey.",
      "We invite you to explore our website to learn more about our physicians, services, and comprehensive approach to digestive health. We look forward to partnering with you in achieving your best health and well-being.",
    ],
    physiciansHeading: "Our physicians",
    physiciansLead:
      "Three board-certified gastroenterologists, supported by family nurse practitioners and an infusion nurse.",
    physiciansCta: "Meet the full team",
    testimonialsHeading: "What patients say",
    testimonialsNote: "Reviews shared by our patients, in their own words.",
    railLabel: "Patient testimonials",
    /* What a screen reader calls the rail and each card on it. */
    railRole: "carousel",
    railCardRole: "slide",
    railPrev: "Previous testimonials",
    railNext: "Next testimonials",
    reviewCta: "Share your experience on Google",
    visitHeading: "Plan your visit",
    visitLead:
      "Two offices serving Tampa Bay, one phone number, and a staffed text line for whenever calling is hard.",
  },

  about: {
    title: "About Us",
    body: [
      "At Westchase Gastroenterology, we believe exceptional healthcare begins with listening. For years, our practice has been dedicated to providing comprehensive digestive care to patients throughout Tampa Bay with a personalized, compassionate approach.",
      "Conveniently located in the heart of Westchase and Lutz, our team of board-certified gastroenterologists and highly trained healthcare professionals specializes in the prevention, diagnosis, and treatment of a full spectrum of gastrointestinal disorders. From routine screenings and preventive care to the management of complex digestive diseases, we are committed to helping our patients achieve optimal health and wellness.",
      "Our physicians bring decades of experience and advanced expertise in gastroenterology, therapeutic endoscopy, endoscopic ultrasound, colorectal cancer prevention, and the treatment of acute and chronic diseases. We combine the latest medical technology with evidence-based care to deliver the highest standards of treatment in a welcoming and comfortable environment.",
      "At Westchase Gastroenterology, we understand that every patient is unique. That's why we take the time to educate, guide, and partner with our patients throughout their healthcare journey. Whether you are visiting us for a screening colonoscopy, evaluation of digestive symptoms, liver care, infusion therapy, weight management services, or advanced gastrointestinal procedures, you can trust that you are receiving care tailored to your individual needs.",
      "Our mission is simple: to provide outstanding medical care with compassion, integrity, and respect while improving the digestive health of our community.",
    ],
    whyHeading: "Why Patients Choose Westchase Gastroenterology",
    whyItems: [
      "Board-Certified Gastroenterologists",
      "Comprehensive Digestive Care",
      "Advanced Endoscopic Procedures",
      "Colon Cancer Screening & Prevention",
      "Infusion Therapy Services",
      "Liver Ultrasound & Elastography",
      "Capsule Endoscopy (PillCam)",
      "Hemorrhoid Banding",
      "Weight Loss & Wellness Programs",
      "Convenient Tampa Bay Locations",
    ],
    closing:
      "At Westchase Gastroenterology, your health, comfort, and well-being are our highest priorities. We are honored to serve the Tampa Bay community and look forward to caring for you and your family.",
  },

  services: {
    title: "Services",
    conditionsIntro:
      "The physicians at Westchase Gastroenterology diagnose and provide a wide range of medical services and treatment options for the following medical conditions:",
    conditionsHeading: "Conditions we treat",
    proceduresHeading: "Procedures we perform",
    proceduresIntro:
      "Our board-certified physicians also perform the following procedures in affiliation with AdventHealth Surgery Center Wellswood & AdventHealth Carrollwood:",
    prepNote: "Preparing for a procedure?",
    prepNoteBody: "Find your preparation instructions or request them from our team.",
    prepNoteCta: "Procedure preparation",
  },

  physicians: {
    title: "Physicians",
    intro:
      "At Westchase Gastroenterology, clinical excellence is our standard. Our physicians are highly credentialed specialists who combine decades of experience with ongoing advanced education to remain leaders in digestive and liver disease care. Their dedication to innovation, compassion, and exceptional outcomes ensures that every patient receives the highest level of personalized treatment.",
    physiciansHeading: "Our physicians",
    boardCertifiedLabel: "Board certified",
    languagesLabel: "Languages",
    card: {
      label: "Profile card",
      hint: "Open to read",
      zoomIn: "Zoom in",
      zoomOut: "Zoom out",
      zoomReset: "Reset zoom",
      download: "Download the card",
      loading: "Loading the card…",
      hintTouch: "Pinch or double-tap to zoom",
      hintPointer: "Scroll or double-click to zoom",
    },
    npsHeading: "Nurse Practitioners",
    npsRole: "Family Nurse Practitioners",
    npsLead:
      "Expert care, compassionate providers: our nurse practitioners are dedicated to your digestive health and overall wellness.",
    infusionHeading: "Infusion Services",
    biologicsMedication: "Medication",
    biologicsGeneric: "Generic name",
    biologicsFor: "Used for",
    teamHeading: "Team Members / Equipo de Trabajo",
    teamBody:
      "Behind every visit is our office team: the people who answer your calls and texts, coordinate scheduling and insurance, and make both offices run smoothly.",
  },

  gallery: {
    title: "Office Gallery",
    intro:
      "A look inside our offices. Both locations share one phone number, one text line, and the same standard of care.",
    photos: {
      storefront: "The entrance of our Tampa office on Sheldon Road",
      lobby: "The front desk and lobby of our office",
      lobby2: "The reception area of our office",
      decoratedLobby: "The office lobby decorated with international soccer flags",
    },
    reviewsHeading: "Check out our reviews",
    reviewsBody:
      "Patient reviews help neighbors find care they can trust. Read what patients say about us, or share your own experience.",
    reviewGoogle: "Review us on Google",
    healthgradesTampa: "Healthgrades: Tampa office",
    healthgradesLutz: "Healthgrades: Lutz office",
  },

  newPatients: {
    title: "New Patients",
    subtitle: "Patient forms, maps, and directions for your first visit",
    intro:
      "Planning your first visit to Westchase Gastroenterology. On this page, you'll find the information you need to get started, such as a map and directions to our office. To save you time, we've also included our new patient forms, which you can complete before visiting our office.",
    missionHeading: "Mission Statement",
    missionIntro:
      "Our practice is working together to realize a shared vision of uncompromising excellence in gastroenterology. To fulfill this mission, we are committed to:",
    missionItems: [
      "Listening to those we are privileged to serve.",
      "Earn the trust and respect of patients, profession and community.",
      "Exceed your expectations.",
      "Ensure a creative, challenging and compassionate professional environment.",
      "Strive for continuous improvement at all levels.",
    ],
    formsHeading: "Patient Forms",
    // i5-waiver 2026-07-28 newPatients.formsIntro: the EN/ES clause binds to
    // The external Hushforms packet only — no claim about the site's languages.
    formsIntro:
      "The fastest option is our secure online packet — the packet itself is available in English and Spanish. Complete it from any device before your first visit:",
    // i5-waiver 2026-07-28 newPatients.formsOnlineEn: the external Hushforms
    // Packet really is English-only; the label says so honestly.
    formsOnlineEn: "Online New Patient Forms (English)",
    // i5-waiver 2026-07-28 newPatients.formsOnlineEs: the external Hushforms
    // Packet really is Spanish-only; the label says so honestly.
    formsOnlineEs: "Online New Patient Forms (Spanish)",
    formsPrintableIntro:
      "Prefer paper? These printable forms are being updated; text us and we'll send you the current versions, or complete them at the front desk when you arrive.",
    insuranceHeading: "Insurance and Billing",
    insuranceBody:
      "Please contact our office to verify acceptance of your insurance plan. Qualifications for insurance coverage may differ due to the uniqueness of each procedure. We are happy to file insurance for your reimbursement as long as you are free to choose your own gastroenterologist.",
    paymentHeading: "Payment Options",
    paymentBody: "Please see our Financial Coordinator for details.",
    expectHeading: "What To Expect",
    expectBody:
      "Being well-prepared for your appointment will ensure that the doctor has all of the needed information to provide the best possible care for you. It will also help alleviate any unnecessary anxiety you may be feeling prior to your first appointment. Educate yourself on your symptoms by reviewing the content on this website. Also, take some time to review our physicians page and familiarize yourself with the doctors. We look forward to your first visit.",
  },

  procedurePrep: {
    title: "Procedure Preparation",
    intro:
      "Following your preparation instructions exactly is the most important thing you can do for an accurate exam. Your care team tells you which prep applies to you — the instructions below match each prep we prescribe, in full, ready to read or print.",
    unsure: "Not sure which prep is yours?",
    unsureBody:
      "Text us at (813) 564-0315 with your name and appointment date, and we'll confirm your prep and send you the right instructions.",
    view: "View instructions",
    print: "Print these instructions",
    backToAll: "All preparation instructions",
    printPhoneLabel: "Telephone",
    printTextLabel: "Text line",
    blanksHint:
      "Blank lines are your appointment details — our team confirms them when your procedure is scheduled. Write them on your printed copy.",
    questionsHeading: "Questions about your prep?",
    questionsBody:
      "If anything in these instructions is unclear, or your medications aren't covered here, contact our office before you start your prep.",
  },

  resources: {
    title: "Patient Resources",
    intro:
      "Trusted organizations our physicians recommend for learning more about digestive conditions, plus our own patient education library and information sheets.",
    educationHeading: "Our patient education library",
    educationBody:
      "Plain-language pages on the procedures we perform and the conditions we treat — written for patients in English, Spanish, Vietnamese, Korean, and Arabic.",
    educationCta: "Browse patient education",
    asgeHeading: "More from the ASGE",
    asgeBody:
      "The American Society for Gastrointestinal Endoscopy also publishes patient guides to GI conditions and procedures.",
    educationCtaConditions: "ASGE guides: conditions",
    educationCtaProcedures: "ASGE guides: procedures and treatments",
    orgsHeading: "Organizations by topic",
    professionalHeading: "Professional organizations",
    sheetsHeading: "Disease information sheets",
    sheetsIntro:
      "Every topic below is readable right here on the site. Printable take-home versions are being refreshed by our office and will appear as download links as they're ready.",
  },

  blog: {
    title: "Blog",
    intro:
      "Practical articles on digestive health from our practice: screenings, symptoms worth checking, and the everyday habits that keep your gut comfortable.",
    postedLabel: "Posted",
    readPost: "Read article",
    backToBlog: "All articles",
    moreHeading: "Keep reading",
    archiveNote: "Looking for an older article? Text or call the office and we'll be glad to help.",
  },

  education: {
    title: "Patient Education",
    intro:
      "Plain-language explanations of the procedures we perform and the conditions we treat. Every page is available in English, Spanish, Vietnamese, Korean, and Arabic.",
    proceduresHeading: "Procedures and tests",
    proceduresIntro: "What to expect before, during, and after common GI procedures.",
    conditionsHeading: "Conditions",
    conditionsIntro: "Symptoms, diagnosis, and management of common digestive conditions.",
    backToLibrary: "All education topics",
    sheetHeading: "Take-home information sheet",
    sheetBodyAvailable: "Download the printable version of this topic to keep or share.",
    sheetBodyPending:
      "A printable version from our office is on the way. In the meantime, this page has the same information — or ask at the front desk.",
    relatedHeading: "Related",
    prepCta: "Preparing for a procedure? See preparation instructions",
    questionsHeading: "Questions about your care?",
    questionsBody:
      "This page is general education, not personal medical advice. Your care team is happy to talk through what it means for you.",
  },

  contact: {
    title: "Contact Us",
    intro:
      "Two offices, one team. Call, text, or send an appointment request; we'll take it from there.",
    formHeading: "Send an appointment request",
    locationsHeading: "Our offices",
  },

  appointment: {
    title: "Request an Appointment",
    intro:
      "To request appointment availability, please fill out the form below. Our scheduling coordinator will contact you to confirm your appointment.",
    phiWarning: "Please do not submit any Protected Health Information (PHI).",
    form: {
      name: "Full name",
      phone: "Phone number",
      email: "Email address",
      emailOptional: "(optional)",
      location: "Preferred office",
      locationAny: "Either office",
      time: "Preferred time",
      timeMorning: "Morning",
      timeAfternoon: "Afternoon",
      timeAny: "Any time",
      message: "Reason for requesting this appointment (brief)",
      messageHint: "Optional. Please avoid medical details; we'll take those by phone.",
      submit: "Send request",
      submitting: "Sending…",
      errName: "Please tell us your name.",
      errPhone: "Enter a valid phone number.",
      errEmail: "Enter a valid email address.",
      doneHeading: "Request received",
      doneBody:
        "Thank you. Our scheduling coordinator will contact you to confirm your appointment. If you need us sooner, call or text the office.",
      failHeading: "We could not send your request",
      failBody:
        "Your request was not saved. Please call or text our office instead — we're happy to help directly.",
      unknownHeading: "We're not sure your request went through",
      unknownBody:
        "Send the form again, without changing it, and we will check. It will not create a second request. You can also call or text us.",
      expiredHeading: "This page was open for a long time",
      expiredBody: "Your request was not saved. Please send it again, or call or text us.",
      conflictHeading: "This form was already sent",
      conflictBody:
        "We have your first request, so these changes were not saved. Please call or text us to change it.",
    },
  },

  requestReceipt: {
    successHeading: "Request received",
    successBody:
      "Thank you. A scheduling coordinator will contact you to confirm appointment availability.",
    failureHeading: "We could not send your request",
    failureBody: "Your request was not saved. Please call or text our office so we can help.",
    unknownBody: "Please call or text us to confirm before submitting again.",
    contactLine: "Call or text us:",
  },
};

type DeepReadonly<T> = T extends (...args: never[]) => void
  ? T
  : T extends (infer E)[]
    ? readonly DeepReadonly<E>[]
    : T extends object
      ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
      : T;

/** Dictionaries are immutable copy tables shared by every page and component. */
export type Dictionary = DeepReadonly<typeof en>;
