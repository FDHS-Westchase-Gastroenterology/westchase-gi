// Spanish copy. The homepage welcome block is the practice's own published
// Spanish text, verbatim (including its closing line). Remaining passages are
// Careful translations of the practice's English copy, in a neutral,
// Respectful "usted" register, pending the practice's native-speaker review.

import type { Dictionary } from "./en";

export const es: Dictionary = {
  locale: "es",
  meta: {
    home: {
      title: "Westchase Gastroenterology | Gastroenterólogos en Tampa y Lutz, FL",
      description:
        "Westchase Gastroenterology ofrece atención digestiva integral en Tampa y Lutz, FL. Gastroenterólogos certificados, colonoscopia y endoscopia, atención bilingüe. Llame al (813) 920-8882.",
    },
    about: {
      title: "Nosotros",
      description:
        "Conozca Westchase Gastroenterology: gastroenterólogos certificados que sirven a Tampa Bay con atención digestiva integral en Westchase y Lutz.",
    },
    services: {
      title: "Servicios",
      description:
        "Condiciones que tratamos y procedimientos que realizamos: colonoscopia, endoscopia superior, CPRE, ultrasonido endoscópico, elastografía hepática, ligadura de hemorroides y más en Tampa y Lutz, FL.",
    },
    physicians: {
      title: "Médicos",
      description:
        "Conozca a los médicos de Westchase Gastroenterology: John Chang, MD, FACG; Amir Awad, MD; y Alfredo Mendoza, MD, MS, junto con nuestras enfermeras practicantes y el equipo.",
    },
    gallery: {
      title: "Nuestra Oficina",
      description:
        "Conozca por dentro las oficinas de Westchase Gastroenterology en Tampa y Lutz, con datos de contacto y horarios.",
    },
    newPatients: {
      title: "Pacientes Nuevos",
      description:
        "Todo lo que necesita para su primera visita a Westchase Gastroenterology: formularios en línea, información de seguros y qué esperar.",
    },
    procedurePrep: {
      title: "Preparación para Procedimientos",
      description:
        "Instrucciones de preparación paso a paso para colonoscopia, EGD y otros procedimientos digestivos en Westchase Gastroenterology — disponibles en línea y para imprimir.",
    },
    resources: {
      title: "Recursos para Pacientes",
      description:
        "Recursos educativos confiables e información sobre enfermedades digestivas de las principales organizaciones de gastroenterología, seleccionados por Westchase Gastroenterology.",
    },
    contact: {
      title: "Contáctenos",
      description:
        "Contacte a Westchase Gastroenterology: teléfono (813) 920-8882, línea de texto (813) 564-0315. Oficinas en 11912 Sheldon Road, Tampa y 4695 Van Dyke Road, Lutz.",
    },
    appointment: {
      title: "Solicitar una Cita",
      description:
        "Solicite una cita con Westchase Gastroenterology en Tampa o Lutz, FL. Nuestra coordinadora de citas le contactará para confirmar.",
    },
    blog: {
      title: "Blog",
      description:
        "Artículos de salud digestiva de Westchase Gastroenterology: colonoscopia, exámenes de detección, nutrición, reflujo y salud intestinal.",
    },
    patientEducation: {
      title: "Educación para Pacientes",
      description:
        "Educación en lenguaje sencillo de Westchase Gastroenterology: procedimientos digestivos como la colonoscopia y la endoscopia, y condiciones desde el reflujo hasta la enfermedad de Crohn.",
    },
  },

  common: {
    skipToContent: "Ir al contenido",
    menu: "Menú",
    close: "Cerrar",
    call: "Llamar",
    callUs: "Llame al (813) 920-8882",
    textUs: "Texto al (813) 564-0315",
    textLine: "Línea de texto",
    textLineHuman: "Un miembro de nuestro equipo responde los textos en un plazo de 24 horas.",
    requestAppointment: "Solicitar cita",
    patientPortal: "Portal del paciente",
    languageLabel: "Idioma",
    languageChooser: {
      eyebrow: "Idioma del sitio web",
      title: "Elija su idioma",
      description:
        "Elija el idioma que desea usar en este sitio web. Puede cambiarlo en cualquier momento desde el menú Idioma.",
      suggested: "Sugerido",
      // i5-waiver 2026-07-28 common.languageChooser.continue: action label naming
      // The current locale, not an availability claim.
      continue: "Continuar en español",
      // i5-waiver 2026-07-28 common.languageChooser.close: action label naming
      // The current locale, not an availability claim.
      close: "Cerrar el selector de idioma y continuar en español",
    },
    getDirections: "Cómo llegar",
    learnMore: "Más información",
    banner: {
      headline: "¡Estamos aceptando pacientes nuevos!",
      body: "Ahora formamos parte de Florida Digestive Health Specialists, brindando atención gastroenterológica de la más alta calidad en las comunidades que servimos.",
      cta: "Solicitar cita",
      dismiss: "Cerrar este aviso",
    },
    nav: {
      home: "Inicio",
      about: "Nosotros",
      aboutUs: "Nosotros",
      services: "Servicios",
      physicians: "Médicos",
      gallery: "Nuestra Oficina",
      newPatients: "Pacientes Nuevos",
      procedurePrep: "Preparación para Procedimientos",
      resources: "Recursos para Pacientes",
      patientEducation: "Educación para Pacientes",
      blog: "Blog",
      contact: "Contáctenos",
      appointment: "Solicitar Cita",
      // i5-waiver 2026-07-28 common.nav.formsEn: the external Hushforms packet
      // Really is English-only; the label says so honestly.
      formsEn: "Formularios para pacientes nuevos (inglés)",
      // i5-waiver 2026-07-28 common.nav.formsEs: the external Hushforms packet
      // Really is Spanish-only; the label says so honestly.
      formsEs: "Formularios para pacientes nuevos (español)",
      printableForms: "Formularios para imprimir",
    },
    hours: {
      heading: "Horario de Atención",
      subheading: "Nuestro horario regular",
      weekdays: "Lunes – Viernes",
      weekend: "Sábado – Domingo",
      closed: "Cerrado",
      confirmNote:
        "Por favor llame a nuestro teléfono principal, (813) 920-8882, para confirmar disponibilidad.",
    },
    days: ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"],
    contactCard: {
      phone: "Teléfono",
      fax: "Fax",
      email: "Correo electrónico",
      text: "Línea de texto",
      hoursLabel: "Horario",
    },
    docs: {
      download: "Descargar PDF",
      pending: "En actualización",
      pendingExplainer:
        "Este documento se está actualizando. Envíenos un texto y le mandaremos la versión vigente, o recójala en la recepción.",
      requestByText: "Solicitar por texto",
      readOnline: "Leer en línea",
      viewInstructions: "Ver instrucciones",
      printablePending: "Versión para imprimir en camino",
      newPatientHeading: "Formularios para imprimir",
      prepHeading: "Instrucciones de preparación",
      diseaseHeading: "Hojas informativas sobre enfermedades",
    },
    footer: {
      locationsHeading: "Nuestras Oficinas / Our Locations",
      contactHeading: "Contacto",
      exploreHeading: "Explorar",
      patientsHeading: "Para Pacientes",
      phoneNote:
        "Debido al alto volumen de llamadas, es posible que no siempre podamos contestar de inmediato. Para su conveniencia, también puede comunicarse con nuestra oficina a través de la línea de texto al (813) 564-0315. Agradecemos su paciencia y esperamos poder ayudarle.",
      emailNote:
        "Si no logra comunicarse con nuestra oficina por teléfono, puede enviar su solicitud a nuestro correo",
      sisterClinic: "Nuestro socio de bienestar:",
      copyright: "Westchase Gastroenterology. Todos los derechos reservados.",
      networkLine: "Parte de Florida Digestive Health Specialists.",
      reviewHeading: "¿Cómo fue su visita?",
      reviewBody:
        "Una reseña de un minuto ayuda a otros pacientes a encontrar atención digestiva de confianza.",
      reviewGoogle: "Escriba una reseña en Google",
      reviewFacebook: "Escriba una reseña en Facebook",
      reviewMore: "Todas las opciones de reseña",
    },
    textBand: {
      heading: "¿Prefiere enviar un texto?",
      body: "Envíenos un mensaje al (813) 564-0315. Un miembro de nuestro equipo, no un robot, lee y responde los textos en un plazo de 24 horas.",
      cta: "Texto al (813) 564-0315",
    },
    maps: {
      heading: "Mapas y Direcciones",
      lead: "Encuéntrenos en Westchase y Lutz. Explore el mapa o abra las direcciones paso a paso en su aplicación de mapas.",
      titles: {
        tampa: "Mapa a nuestra oficina de Tampa, 11912 Sheldon Road",
        lutz: "Mapa a nuestra oficina de Lutz, 4695 Van Dyke Road",
      },
    },
  },

  home: {
    heroKicker: "Atención digestiva certificada en Tampa Bay",
    heroTitle: "Su salud digestiva, en buenas manos",
    heroLead:
      "Gastroenterología integral en Westchase y Lutz: colonoscopias de detección, endoscopia avanzada y cuidado del hígado con médicos que se toman el tiempo de escuchar.",
    heroPhoto: "El equipo de Westchase Gastroenterology en nuestra oficina de Tampa",
    tiles: {
      heading: "¿Cómo podemos ayudarle hoy?",
      prep: {
        title: "Preparación para Procedimientos",
        sub: "Instrucciones paso a paso antes de su procedimiento",
      },
      forms: {
        title: "Formularios para Pacientes Nuevos",
        sub: "Complete su paquete en línea antes de su visita",
      },
      physicians: { title: "Conozca a Nuestros Médicos", sub: "Gastroenterólogos certificados" },
      directions: { title: "Mapas y Direcciones", sub: "Dos oficinas: Tampa y Lutz" },
    },
    welcomeHeading: "Bienvenido a Westchase Gastroenterology",
    welcome: [
      "En Westchase Gastroenterology, nos dedicamos a brindar atención digestiva excepcional con compasión, experiencia y un enfoque personalizado. Con orgullo hemos servido a la comunidad de Tampa Bay durante muchos años. Nuestras oficinas están convenientemente ubicadas en Westchase y Lutz, ofreciendo atención integral para enfermedades gastrointestinales cerca de su hogar.",
      "Nuestros médicos certificados por la junta médica se especializan en Medicina Interna y Gastroenterología. Diagnosticamos y tratamos una amplia variedad de trastornos digestivos y enfermedades del hígado, desde problemas gastrointestinales comunes hasta afecciones complejas y avanzadas. Nuestros proveedores cuentan con amplia experiencia en endoscopia terapéutica avanzada, ultrasonido endoscópico, prevención del cáncer colorrectal y manejo de enfermedades agudas y crónicas.",
      "Estamos comprometidos con la promoción de la salud digestiva mediante la atención preventiva, la detección temprana y las opciones de tratamiento innovadoras. Como firmes defensores de la prevención del cáncer colorrectal, ofrecemos colonoscopias de detección en múltiples ubicaciones convenientes en toda el área de Tampa Bay.",
      "En Westchase Gastroenterology, nuestro objetivo es simple: brindar atención médica de la más alta calidad mientras nos aseguramos de que cada paciente se sienta escuchado, respetado y apoyado durante todo su proceso de atención médica.",
      "Lo invitamos a explorar nuestro sitio web para conocer más sobre nuestros médicos, servicios y nuestro enfoque integral para la salud digestiva. Esperamos tener la oportunidad de acompañarlo y ayudarlo a alcanzar su mejor estado de salud y bienestar.",
      "Su salud digestiva es nuestra prioridad. 💙",
    ],
    physiciansHeading: "Nuestros médicos",
    physiciansLead:
      "Tres gastroenterólogos certificados, con el apoyo de enfermeras practicantes familiares y una enfermera de infusión.",
    physiciansCta: "Conozca a todo el equipo",
    testimonialsHeading: "Lo que dicen nuestros pacientes",
    // i5-waiver 2026-07-28 home.testimonialsNote: settled decision — testimonials
    // Stay English-only in every locale, with this explicit qualifier.
    testimonialsNote:
      "Reseñas compartidas por nuestros pacientes, en sus propias palabras (en inglés).",
    railLabel: "Testimonios de pacientes",
    /* What a screen reader calls the rail and each card on it. */
    railRole: "carrusel",
    railCardRole: "tarjeta",
    railPrev: "Testimonios anteriores",
    railNext: "Siguientes testimonios",
    reviewCta: "Comparta su experiencia en Google",
    visitHeading: "Planifique su visita",
    visitLead:
      "Dos oficinas al servicio de Tampa Bay, un solo número de teléfono y una línea de texto atendida por personas para cuando llamar es difícil.",
  },

  about: {
    title: "Nosotros",
    body: [
      "En Westchase Gastroenterology, creemos que la atención médica excepcional comienza por escuchar. Durante años, nuestra práctica se ha dedicado a brindar atención digestiva integral a los pacientes de Tampa Bay con un enfoque personalizado y compasivo.",
      "Convenientemente ubicado en el corazón de Westchase y Lutz, nuestro equipo de gastroenterólogos certificados y profesionales de la salud altamente capacitados se especializa en la prevención, el diagnóstico y el tratamiento de todo el espectro de trastornos gastrointestinales. Desde exámenes de rutina y atención preventiva hasta el manejo de enfermedades digestivas complejas, estamos comprometidos a ayudar a nuestros pacientes a alcanzar una salud y un bienestar óptimos.",
      "Nuestros médicos aportan décadas de experiencia y conocimientos avanzados en gastroenterología, endoscopia terapéutica, ultrasonido endoscópico, prevención del cáncer colorrectal y el tratamiento de enfermedades agudas y crónicas. Combinamos la tecnología médica más reciente con atención basada en evidencia para ofrecer los más altos estándares de tratamiento en un ambiente acogedor y cómodo.",
      "En Westchase Gastroenterology, entendemos que cada paciente es único. Por eso nos tomamos el tiempo para educar, guiar y acompañar a nuestros pacientes a lo largo de su proceso de atención médica. Ya sea que nos visite para una colonoscopia de detección, la evaluación de síntomas digestivos, el cuidado del hígado, terapia de infusión, servicios de control de peso o procedimientos gastrointestinales avanzados, puede confiar en que recibirá una atención adaptada a sus necesidades individuales.",
      "Nuestra misión es simple: brindar atención médica sobresaliente con compasión, integridad y respeto, mejorando la salud digestiva de nuestra comunidad.",
    ],
    whyHeading: "Por qué los pacientes eligen Westchase Gastroenterology",
    whyItems: [
      "Gastroenterólogos certificados",
      "Atención digestiva integral",
      "Procedimientos endoscópicos avanzados",
      "Detección y prevención del cáncer de colon",
      "Servicios de terapia de infusión",
      "Ultrasonido hepático y elastografía",
      "Cápsula endoscópica (PillCam)",
      "Ligadura de hemorroides",
      "Programas de pérdida de peso y bienestar",
      "Ubicaciones convenientes en Tampa Bay",
    ],
    closing:
      "En Westchase Gastroenterology, su salud, su comodidad y su bienestar son nuestras máximas prioridades. Es un honor servir a la comunidad de Tampa Bay y esperamos poder cuidar de usted y de su familia.",
  },

  services: {
    title: "Servicios",
    conditionsIntro:
      "Los médicos de Westchase Gastroenterology diagnostican y ofrecen una amplia gama de servicios médicos y opciones de tratamiento para las siguientes condiciones:",
    conditionsHeading: "Condiciones que tratamos",
    proceduresHeading: "Procedimientos que realizamos",
    proceduresIntro:
      "Nuestros médicos certificados también realizan los siguientes procedimientos en afiliación con AdventHealth Surgery Center Wellswood y AdventHealth Carrollwood:",
    prepNote: "¿Se está preparando para un procedimiento?",
    prepNoteBody: "Encuentre sus instrucciones de preparación o solicítelas a nuestro equipo.",
    prepNoteCta: "Preparación para procedimientos",
  },

  physicians: {
    title: "Médicos",
    intro:
      "En Westchase Gastroenterology, la excelencia clínica es nuestro estándar. Nuestros médicos son especialistas altamente acreditados que combinan décadas de experiencia con educación avanzada continua para mantenerse a la vanguardia del cuidado de las enfermedades digestivas y del hígado. Su dedicación a la innovación, la compasión y los resultados excepcionales garantiza que cada paciente reciba el más alto nivel de tratamiento personalizado.",
    physiciansHeading: "Nuestros médicos",
    boardCertifiedLabel: "Certificado por la junta",
    languagesLabel: "Idiomas",
    card: {
      label: "Tarjeta de perfil",
      hint: "Abrir para leer",
      zoomIn: "Acercar",
      zoomOut: "Alejar",
      zoomReset: "Restablecer el zoom",
      download: "Descargar la tarjeta",
      loading: "Cargando la tarjeta…",
      hintTouch: "Pellizque o toque dos veces para acercar",
      hintPointer: "Use la rueda del ratón o haga doble clic para acercar",
    },
    npsHeading: "Enfermeras Practicantes",
    npsRole: "Enfermeras Practicantes Familiares",
    npsLead:
      "Atención experta y proveedoras compasivas: nuestras enfermeras practicantes están dedicadas a su salud digestiva y bienestar general.",
    infusionHeading: "Servicios de Infusión",
    biologicsMedication: "Medicamento",
    biologicsGeneric: "Nombre genérico",
    biologicsFor: "Se usa para",
    teamHeading: "Equipo de Trabajo / Team Members",
    teamBody:
      "Detrás de cada visita está nuestro equipo de oficina: las personas que contestan sus llamadas y textos, coordinan citas y seguros, y hacen que ambas oficinas funcionen sin contratiempos.",
  },

  gallery: {
    title: "Nuestra Oficina",
    intro:
      "Conozca nuestras oficinas por dentro. Ambas ubicaciones comparten un mismo teléfono, una misma línea de texto y el mismo estándar de atención.",
    photos: {
      storefront: "La entrada de nuestra oficina de Tampa en Sheldon Road",
      lobby: "La recepción y sala de espera de nuestra oficina",
      lobby2: "El área de recepción de nuestra oficina",
      decoratedLobby:
        "La recepción de nuestra oficina decorada con banderas internacionales de fútbol",
    },
    reviewsHeading: "Nuestras reseñas",
    reviewsBody:
      "Las reseñas de los pacientes ayudan a otros vecinos a encontrar atención de confianza. Lea lo que dicen nuestros pacientes o comparta su propia experiencia.",
    reviewGoogle: "Escriba una reseña en Google",
    healthgradesTampa: "Healthgrades: oficina de Tampa",
    healthgradesLutz: "Healthgrades: oficina de Lutz",
  },

  newPatients: {
    title: "Pacientes Nuevos",
    subtitle: "Formularios, mapas y direcciones para su primera visita",
    intro:
      "Está planificando su primera visita a Westchase Gastroenterology. En esta página encontrará la información necesaria para comenzar, como el mapa y las direcciones a nuestra oficina. Para ahorrarle tiempo, también incluimos nuestros formularios para pacientes nuevos, que puede completar antes de su visita.",
    missionHeading: "Nuestra Misión",
    missionIntro:
      "Nuestra práctica trabaja unida para hacer realidad una visión compartida de excelencia sin concesiones en gastroenterología. Para cumplir esta misión, nos comprometemos a:",
    missionItems: [
      "Escuchar a quienes tenemos el privilegio de servir.",
      "Ganar la confianza y el respeto de los pacientes, la profesión y la comunidad.",
      "Superar sus expectativas.",
      "Asegurar un ambiente profesional creativo, exigente y compasivo.",
      "Buscar la mejora continua en todos los niveles.",
    ],
    formsHeading: "Formularios para Pacientes",
    // i5-waiver 2026-07-28 newPatients.formsIntro: the EN/ES clause binds to
    // The external Hushforms packet only — no claim about the site's languages.
    formsIntro:
      "La opción más rápida es nuestro paquete seguro en línea — el paquete está disponible en español e inglés. Complételo desde cualquier dispositivo antes de su primera visita:",
    // i5-waiver 2026-07-28 newPatients.formsOnlineEn: the external Hushforms
    // Packet really is English-only; the label says so honestly.
    formsOnlineEn: "Formularios en línea para pacientes nuevos (inglés)",
    // i5-waiver 2026-07-28 newPatients.formsOnlineEs: the external Hushforms
    // Packet really is Spanish-only; the label says so honestly.
    formsOnlineEs: "Formularios en línea para pacientes nuevos (español)",
    formsPrintableIntro:
      "¿Prefiere papel? Estos formularios para imprimir se están actualizando; envíenos un texto y le mandaremos las versiones vigentes, o complételos en la recepción cuando llegue.",
    insuranceHeading: "Seguros y Facturación",
    insuranceBody:
      "Por favor comuníquese con nuestra oficina para verificar la aceptación de su plan de seguro. Los requisitos de cobertura pueden variar debido a la particularidad de cada procedimiento. Con gusto presentamos la reclamación a su seguro para su reembolso, siempre que usted tenga la libertad de elegir a su propio gastroenterólogo.",
    paymentHeading: "Opciones de Pago",
    paymentBody: "Por favor consulte con nuestra Coordinadora Financiera para más detalles.",
    expectHeading: "Qué Esperar",
    expectBody:
      "Llegar bien preparado a su cita garantiza que el médico cuente con toda la información necesaria para brindarle la mejor atención posible. También ayuda a aliviar la ansiedad que pueda sentir antes de su primera cita. Infórmese sobre sus síntomas revisando el contenido de este sitio web y tómese un momento para visitar la página de nuestros médicos y familiarizarse con ellos. Esperamos su primera visita.",
  },

  procedurePrep: {
    title: "Preparación para Procedimientos",
    intro:
      "Seguir sus instrucciones de preparación al pie de la letra es lo más importante que puede hacer para un examen preciso. Su equipo de atención le indica cuál preparación le corresponde — las instrucciones a continuación corresponden a cada preparación que recetamos, completas, listas para leer o imprimir.",
    unsure: "¿No está seguro de cuál es su preparación?",
    unsureBody:
      "Envíenos un texto al (813) 564-0315 con su nombre y la fecha de su cita, y le confirmaremos su preparación y le enviaremos las instrucciones correctas.",
    view: "Ver instrucciones",
    print: "Imprimir estas instrucciones",
    backToAll: "Todas las instrucciones de preparación",
    printPhoneLabel: "Teléfono",
    printTextLabel: "Línea de texto",
    blanksHint:
      "Las líneas en blanco son los detalles de su cita — nuestro equipo se los confirma cuando se programa su procedimiento. Escríbalos en su copia impresa.",
    questionsHeading: "¿Preguntas sobre su preparación?",
    questionsBody:
      "Si algo en estas instrucciones no está claro, o sus medicamentos no aparecen aquí, comuníquese con nuestra oficina antes de comenzar su preparación.",
  },

  resources: {
    title: "Recursos para Pacientes",
    intro:
      "Organizaciones confiables que nuestros médicos recomiendan para aprender más sobre las enfermedades digestivas, además de nuestra propia biblioteca educativa y hojas informativas.",
    educationHeading: "Nuestra biblioteca de educación para pacientes",
    educationBody:
      "Páginas en lenguaje sencillo sobre los procedimientos que realizamos y las condiciones que tratamos — escritas para pacientes en inglés, español, vietnamita, coreano y árabe.",
    educationCta: "Ver la educación para pacientes",
    asgeHeading: "Más recursos de la ASGE",
    // i5-waiver 2026-07-28 resources.asgeBody: the external ASGE guides really
    // Are English-only; the qualifier is the truth.
    asgeBody:
      "La Sociedad Americana de Endoscopia Gastrointestinal (ASGE) también publica guías para pacientes sobre condiciones y procedimientos digestivos (en inglés).",
    educationCtaConditions: "Guías de la ASGE: condiciones",
    educationCtaProcedures: "Guías de la ASGE: procedimientos y tratamientos",
    orgsHeading: "Organizaciones por tema",
    professionalHeading: "Organizaciones profesionales",
    sheetsHeading: "Hojas informativas sobre enfermedades",
    sheetsIntro:
      "Todos los temas a continuación se pueden leer aquí mismo en el sitio. Nuestra oficina está renovando las versiones para imprimir y aparecerán como enlaces de descarga a medida que estén listas.",
  },

  blog: {
    title: "Blog",
    intro:
      "Artículos prácticos de salud digestiva de nuestra práctica: exámenes de detección, síntomas que conviene revisar y los hábitos diarios que cuidan su digestión.",
    postedLabel: "Publicado",
    readPost: "Leer artículo",
    backToBlog: "Todos los artículos",
    moreHeading: "Siga leyendo",
    archiveNote:
      "¿Busca un artículo anterior? Envíenos un texto o llame a la oficina y con gusto le ayudamos.",
  },

  education: {
    title: "Educación para Pacientes",
    intro:
      "Explicaciones en lenguaje sencillo de los procedimientos que realizamos y las condiciones que tratamos. Cada página está disponible en inglés, español, vietnamita, coreano y árabe.",
    proceduresHeading: "Procedimientos y estudios",
    proceduresIntro:
      "Qué esperar antes, durante y después de los procedimientos digestivos más comunes.",
    conditionsHeading: "Condiciones",
    conditionsIntro: "Síntomas, diagnóstico y manejo de las condiciones digestivas más comunes.",
    backToLibrary: "Todos los temas educativos",
    sheetHeading: "Hoja informativa para llevar",
    sheetBodyAvailable:
      "Descargue la versión para imprimir de este tema para conservarla o compartirla.",
    sheetBodyPending:
      "La versión para imprimir de nuestra oficina está en camino. Mientras tanto, esta página contiene la misma información — o pregunte en la recepción.",
    relatedHeading: "Relacionado",
    prepCta: "¿Se prepara para un procedimiento? Vea las instrucciones de preparación",
    questionsHeading: "¿Preguntas sobre su atención?",
    questionsBody:
      "Esta página es educación general, no un consejo médico personal. Su equipo de atención con gusto le explica lo que significa para usted.",
  },

  contact: {
    title: "Contáctenos",
    intro:
      "Dos oficinas, un solo equipo. Llame, envíe un texto o mande una solicitud de cita; nosotros nos encargamos del resto.",
    formHeading: "Mande una solicitud de cita",
    locationsHeading: "Nuestras oficinas",
  },

  appointment: {
    title: "Solicitar una Cita",
    intro:
      "Para solicitar disponibilidad de citas, por favor complete el siguiente formulario. Nuestra coordinadora de citas le contactará para confirmar su cita.",
    phiWarning: "Por favor no envíe ninguna Información Médica Protegida (PHI).",
    form: {
      name: "Nombre completo",
      phone: "Número de teléfono",
      email: "Correo electrónico",
      emailOptional: "(opcional)",
      location: "Oficina de preferencia",
      locationAny: "Cualquiera de las dos",
      time: "Horario de preferencia",
      timeMorning: "Por la mañana",
      timeAfternoon: "Por la tarde",
      timeAny: "Cualquier horario",
      message: "Motivo de esta solicitud de cita (breve)",
      messageHint: "Opcional. Evite incluir detalles médicos; esos los tomaremos por teléfono.",
      submit: "Enviar solicitud",
      submitting: "Enviando…",
      errName: "Por favor díganos su nombre.",
      errPhone: "Ingrese un número de teléfono válido.",
      errEmail: "Ingrese un correo electrónico válido.",
      doneHeading: "Solicitud recibida",
      doneBody:
        "Gracias. Nuestra coordinadora de citas le contactará para confirmar su cita. Si nos necesita antes, llame o envíe un texto a la oficina.",
      failHeading: "No pudimos enviar su solicitud",
      failBody:
        "Su solicitud no se guardó. Por favor llame o envíe un mensaje de texto a nuestra oficina; con gusto le ayudaremos directamente.",
      unknownHeading: "No estamos seguros de que su solicitud se haya enviado",
      unknownBody:
        "Envíe el formulario otra vez, sin cambiarlo, y lo comprobaremos. No se creará una segunda solicitud. También puede llamarnos o enviarnos un mensaje de texto.",
      expiredHeading: "Esta página estuvo abierta mucho tiempo",
      expiredBody:
        "Su solicitud no se guardó. Por favor envíela de nuevo, o llámenos o envíenos un mensaje de texto.",
      conflictHeading: "Este formulario ya se envió",
      conflictBody:
        "Tenemos su primera solicitud, así que estos cambios no se guardaron. Por favor llámenos o envíenos un mensaje de texto para cambiarla.",
    },
  },

  requestReceipt: {
    successHeading: "Solicitud recibida",
    successBody:
      "Gracias. Una coordinadora de citas le contactará para confirmar la disponibilidad.",
    failureHeading: "No pudimos enviar su solicitud",
    failureBody:
      "Su solicitud no se guardó. Llame o envíe un texto a nuestra oficina para que podamos ayudarle.",
    unknownBody:
      "Llámenos o envíenos un mensaje de texto para confirmar antes de enviarla de nuevo.",
    contactLine: "Llámenos o envíenos un texto:",
  },
};
