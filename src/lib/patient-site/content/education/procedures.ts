// Patient-education topics, "procedures" group. Ported 1:1 by topic/title from
// The old site's ASGE-licensed article library (legacyId = old library id), but
// Every body below uses ORIGINAL plain-language EN/ES writing — the licensed
// Article text was not reused. Spanish follows the site's neutral Latin-American
// "usted" register; VI/KO/AR are machine translations awaiting native review.

import type { EducationTopic } from "@/lib/patient-site/content/types";

export const procedures: EducationTopic[] = [
  {
    slug: "colorectal-cancer-screening",
    legacyId: "48148",
    group: "procedures",
    title: {
      en: "Understanding Colorectal Cancer Screening",
      es: "Entienda las pruebas de detección del cáncer colorrectal",
      vi: "Tìm hiểu về tầm soát ung thư đại trực tràng",
      ko: "대장암 검진의 이해",
      ar: "فهم فحوصات الكشف المبكر عن سرطان القولون والمستقيم",
    },
    summary: {
      en: "Screening finds polyps and early cancer before symptoms appear, and removing polyps can often keep colorectal cancer from developing at all. Learn when to start and which test options exist.",
      es: "Las pruebas de detección encuentran pólipos y cánceres en etapa temprana antes de que aparezcan síntomas, y extirpar los pólipos a menudo puede evitar que el cáncer colorrectal llegue a desarrollarse. Conozca cuándo comenzar y qué opciones existen.",
      vi: "Tầm soát giúp phát hiện polyp và ung thư giai đoạn sớm trước khi có triệu chứng, và việc cắt bỏ polyp thường có thể ngăn ung thư đại trực tràng hình thành ngay từ đầu. Hãy tìm hiểu khi nào nên bắt đầu và có những lựa chọn xét nghiệm nào.",
      ko: "검진은 증상이 나타나기 전에 용종과 초기 암을 발견하며, 용종을 제거하면 대장암이 아예 생기지 않도록 막을 수 있는 경우가 많습니다. 언제 검진을 시작해야 하는지, 어떤 검사 방법이 있는지 알아보십시오.",
      ar: "تكشف فحوصات الكشف المبكر عن السلائل والسرطان في مراحله المبكرة قبل ظهور الأعراض، وكثيرًا ما يحول استئصال السلائل دون نشوء سرطان القولون والمستقيم من الأساس. تعرف على موعد البدء وخيارات الفحص المتاحة.",
    },
    sections: [
      {
        paragraphs: [
          {
            en: "Colorectal cancer develops in the colon or rectum, usually growing slowly over many years from small growths called polyps. Screening means looking for these polyps, or for early cancer, in people who feel well and have no symptoms. Because polyps can be found and removed before they ever become cancer, screening is one of the few tests that can actually prevent a cancer rather than simply detect it.",
            es: "El cáncer colorrectal se desarrolla en el colon o en el recto, por lo general creciendo lentamente durante muchos años a partir de pequeños crecimientos llamados pólipos. Hacerse pruebas de detección significa buscar esos pólipos, o un cáncer en etapa temprana, en personas que se sienten bien y no tienen síntomas. Como los pólipos pueden encontrarse y extirparse antes de que se conviertan en cáncer, la detección es una de las pocas pruebas que puede realmente prevenir un cáncer, y no solo encontrarlo.",
            vi: "Ung thư đại trực tràng hình thành ở đại tràng hoặc trực tràng, thường phát triển chậm trong nhiều năm từ những khối nhỏ gọi là polyp. Tầm soát nghĩa là tìm những polyp này, hoặc ung thư giai đoạn sớm, ở những người cảm thấy khỏe mạnh và không có triệu chứng. Vì polyp có thể được phát hiện và cắt bỏ trước khi trở thành ung thư, tầm soát là một trong số ít các xét nghiệm thực sự có thể ngăn ngừa ung thư chứ không chỉ phát hiện ra nó.",
            ko: "대장암은 결장이나 직장에 생기며, 보통 용종이라고 하는 작은 혹에서 시작해 여러 해에 걸쳐 천천히 자랍니다. 검진이란 몸이 건강하고 아무 증상이 없는 사람에게서 이러한 용종이나 초기 암을 찾는 것을 말합니다. 용종은 암이 되기 전에 발견하여 제거할 수 있으므로, 검진은 암을 단순히 발견하는 데 그치지 않고 실제로 예방할 수 있는 몇 안 되는 검사 중 하나입니다.",
            ar: "ينشأ سرطان القولون والمستقيم في القولون أو المستقيم، وينمو عادة ببطء على مدى سنوات عديدة انطلاقًا من زوائد صغيرة تُسمى السلائل. ويعني الفحص المبكر البحث عن هذه السلائل، أو عن السرطان في مراحله المبكرة، لدى أشخاص يشعرون بأنهم بخير وليست لديهم أي أعراض. ولأن السلائل يمكن اكتشافها واستئصالها قبل أن تتحول إلى سرطان، يُعد الفحص المبكر من الفحوصات القليلة القادرة فعلًا على الوقاية من السرطان لا مجرد اكتشافه.",
          },
          {
            en: "Your gastroenterologist will help you decide when to start screening and which test fits your health history. Many adults at average risk begin at age 45, and screening may start earlier if colorectal cancer or certain polyps run in the family.",
            es: "Su gastroenterólogo le ayudará a decidir cuándo comenzar y qué prueba se ajusta a su historia de salud. Muchos adultos con riesgo promedio comienzan a los 45 años, y la detección puede empezar antes si hay antecedentes familiares de cáncer colorrectal o de ciertos pólipos.",
            vi: "Bác sĩ chuyên khoa tiêu hóa sẽ giúp quý vị quyết định khi nào bắt đầu tầm soát và xét nghiệm nào phù hợp với tiền sử sức khỏe của quý vị. Nhiều người trưởng thành có nguy cơ trung bình bắt đầu ở tuổi 45, và việc tầm soát có thể bắt đầu sớm hơn nếu trong gia đình có người bị ung thư đại trực tràng hoặc một số loại polyp.",
            ko: "소화기내과 전문의는 언제 검진을 시작할지, 어떤 검사가 본인의 건강 이력에 맞는지 결정하도록 도와드립니다. 평균적인 위험도를 가진 성인은 대개 45세에 검진을 시작하며, 가족 중에 대장암이나 특정 용종이 있었던 경우에는 더 일찍 시작할 수 있습니다.",
            ar: "سيساعدك طبيب الجهاز الهضمي في تحديد موعد بدء الفحص المبكر ونوع الفحص الأنسب لتاريخك الصحي. يبدأ كثير من البالغين ذوي الخطورة المتوسطة في سن 45، وقد يبدأ الفحص مبكرًا عن ذلك إذا كان سرطان القولون والمستقيم أو أنواع معينة من السلائل منتشرة في العائلة.",
          },
        ],
      },
      {
        heading: {
          en: "Why screening matters",
          es: "Por qué es importante la detección",
          vi: "Vì sao tầm soát lại quan trọng",
          ko: "검진이 중요한 이유",
          ar: "أهمية الفحص المبكر",
        },
        paragraphs: [
          {
            en: "Polyps rarely cause symptoms while they are small, so waiting for warning signs is not a reliable plan. When screening finds a polyp, it can usually be removed during the same colonoscopy. When screening finds a cancer early, treatment tends to be simpler and more effective. Your doctor will discuss how your personal and family history affects your timing and choice of test.",
            es: "Los pólipos rara vez causan síntomas mientras son pequeños, así que esperar señales de alarma no es un plan confiable. Cuando la prueba encuentra un pólipo, por lo general puede extirparse durante la misma colonoscopia. Cuando se encuentra un cáncer a tiempo, el tratamiento suele ser más sencillo y más eficaz. Su médico conversará con usted sobre cómo sus antecedentes personales y familiares influyen en el momento y en la elección de la prueba.",
            vi: "Polyp hiếm khi gây triệu chứng khi còn nhỏ, nên chờ đến khi có dấu hiệu cảnh báo không phải là một kế hoạch đáng tin cậy. Khi tầm soát phát hiện polyp, thường có thể cắt bỏ ngay trong chính lần nội soi đại tràng đó. Khi tầm soát phát hiện ung thư sớm, việc điều trị thường đơn giản và hiệu quả hơn. Bác sĩ sẽ trao đổi với quý vị về việc tiền sử bản thân và gia đình ảnh hưởng thế nào đến thời điểm và lựa chọn xét nghiệm.",
            ko: "용종은 작을 때는 증상을 일으키는 일이 드물기 때문에, 경고 신호가 나타나기를 기다리는 것은 믿을 만한 방법이 아닙니다. 검진에서 용종이 발견되면 대개 같은 대장내시경 검사 중에 바로 제거할 수 있습니다. 검진에서 암을 조기에 발견하면 치료가 더 간단하고 효과적인 경향이 있습니다. 담당 의사는 본인과 가족의 병력이 검사 시기와 검사 선택에 어떤 영향을 미치는지 상담해 드립니다.",
            ar: "نادرًا ما تسبب السلائل أعراضًا وهي صغيرة، لذا فإن انتظار علامات التحذير ليس خطة يُعتمد عليها. وعندما يكشف الفحص عن سليلة، يمكن عادة استئصالها خلال تنظير القولون نفسه. وعندما يكشف الفحص عن سرطان في وقت مبكر، يكون العلاج غالبًا أبسط وأكثر فعالية. سيناقش معك طبيبك كيف يؤثر تاريخك الشخصي والعائلي في توقيت الفحص واختيار نوعه.",
          },
        ],
      },
      {
        heading: {
          en: "Your screening options",
          es: "Sus opciones de detección",
          vi: "Các lựa chọn tầm soát của quý vị",
          ko: "검진 방법의 선택지",
          ar: "خيارات الفحص المتاحة لك",
        },
        paragraphs: [
          {
            en: "Colonoscopy is the most complete option. It examines the entire colon, and any polyps found can be removed right away, which is why many patients choose it as their first screening test. When the exam is normal, it usually does not need to be repeated for several years.",
            es: "La colonoscopia es la opción más completa. Examina todo el colon, y cualquier pólipo que se encuentre puede extirparse de inmediato; por eso muchos pacientes la eligen como su primera prueba de detección. Cuando el examen es normal, por lo general no necesita repetirse durante varios años.",
            vi: "Nội soi đại tràng là lựa chọn toàn diện nhất. Phương pháp này kiểm tra toàn bộ đại tràng, và bất kỳ polyp nào được phát hiện đều có thể cắt bỏ ngay, vì vậy nhiều bệnh nhân chọn đây là xét nghiệm tầm soát đầu tiên. Khi kết quả bình thường, thường không cần lặp lại trong nhiều năm.",
            ko: "대장내시경 검사는 가장 완전한 방법입니다. 대장 전체를 살펴보고 발견된 용종을 그 자리에서 바로 제거할 수 있어, 많은 환자분이 첫 검진 검사로 선택합니다. 검사 결과가 정상이면 대개 여러 해 동안 다시 받을 필요가 없습니다.",
            ar: "تنظير القولون هو الخيار الأكثر شمولًا، إذ يفحص القولون بأكمله، ويمكن استئصال أي سلائل تُكتشف على الفور، ولهذا يختاره كثير من المرضى فحصًا أول للكشف المبكر. وعندما تكون نتيجة الفحص طبيعية، لا يلزم عادة تكراره لعدة سنوات.",
          },
          {
            en: "Stool-based tests are done at home on a small sample and look for hidden blood or abnormal cells. They are easier to complete but must be repeated more often, and a positive result still needs to be followed by a colonoscopy. Imaging-based options exist as well, and your gastroenterologist can review which choice makes sense for you.",
            es: "Las pruebas de heces se hacen en casa con una muestra pequeña y buscan sangre oculta o células anormales. Son más fáciles de completar, pero deben repetirse con más frecuencia, y un resultado positivo siempre debe confirmarse con una colonoscopia. También existen opciones basadas en imágenes, y su gastroenterólogo puede revisar con usted cuál tiene sentido en su caso.",
            vi: "Xét nghiệm phân được thực hiện tại nhà trên một mẫu nhỏ, nhằm tìm máu ẩn hoặc tế bào bất thường. Các xét nghiệm này dễ thực hiện hơn nhưng phải lặp lại thường xuyên hơn, và nếu kết quả dương tính thì vẫn cần nội soi đại tràng sau đó. Cũng có các lựa chọn dựa trên chẩn đoán hình ảnh, và bác sĩ chuyên khoa tiêu hóa có thể cùng quý vị xem xét lựa chọn nào phù hợp với quý vị.",
            ko: "대변 검사는 집에서 소량의 검체로 시행하며 잠혈이나 비정상 세포를 찾습니다. 시행하기는 더 쉽지만 더 자주 반복해야 하고, 양성 결과가 나오면 반드시 대장내시경 검사로 확인해야 합니다. 영상 검사를 이용한 방법도 있으므로, 어떤 선택이 본인에게 적합한지 소화기내과 전문의와 상의하실 수 있습니다.",
            ar: "تُجرى فحوصات البراز في المنزل على عينة صغيرة للبحث عن دم خفي أو خلايا غير طبيعية. وهي أسهل إجراءً لكن يجب تكرارها بوتيرة أكبر، والنتيجة الإيجابية تستلزم إجراء تنظير للقولون بعدها. وتوجد كذلك خيارات تعتمد على التصوير، ويمكن لطبيب الجهاز الهضمي مراجعة الخيار الأنسب لك.",
          },
        ],
      },
      {
        heading: {
          en: "How to prepare",
          es: "Cómo prepararse",
          vi: "Cách chuẩn bị",
          ko: "준비 방법",
          ar: "كيف تستعد",
        },
        paragraphs: [
          {
            en: "Stool tests require little preparation beyond following the kit instructions. Colonoscopy requires a bowel preparation: a day of clear liquids and a prescribed laxative solution that empties the colon so your doctor can see clearly. Your care team will give you step-by-step instructions and adjust your regular medicines if needed.",
            es: "Las pruebas de heces requieren poca preparación más allá de seguir las instrucciones del kit. La colonoscopia requiere una preparación intestinal: un día de líquidos claros y una solución laxante recetada que vacía el colon para que su médico pueda ver con claridad. Su equipo de atención le dará instrucciones paso a paso y ajustará sus medicamentos habituales si es necesario.",
            vi: "Xét nghiệm phân hầu như không cần chuẩn bị gì ngoài việc làm theo hướng dẫn của bộ dụng cụ. Nội soi đại tràng cần chuẩn bị ruột: một ngày chỉ dùng chất lỏng trong và uống dung dịch nhuận tràng theo toa để làm sạch đại tràng, giúp bác sĩ quan sát rõ ràng. Đội ngũ chăm sóc sẽ hướng dẫn quý vị từng bước và điều chỉnh các thuốc quý vị đang dùng nếu cần.",
            ko: "대변 검사는 키트 설명서를 따르는 것 외에는 준비할 것이 거의 없습니다. 대장내시경 검사는 장 정결이 필요합니다. 하루 동안 맑은 액체만 섭취하고 처방받은 하제 용액을 복용하여 대장을 비워야 의사가 명확하게 관찰할 수 있습니다. 진료팀이 단계별로 안내해 드리고, 필요하면 평소 복용하는 약을 조정해 드립니다.",
            ar: "لا تتطلب فحوصات البراز سوى القليل من التحضير عدا اتباع التعليمات المرفقة بعدة الفحص. أما تنظير القولون فيتطلب تحضير الأمعاء: يوم من السوائل الصافية ومحلول ملين موصوف يفرغ القولون حتى يتمكن طبيبك من الرؤية بوضوح. سيعطيك فريق الرعاية تعليمات خطوة بخطوة ويعدل أدويتك المعتادة إذا لزم الأمر.",
          },
        ],
      },
      {
        heading: {
          en: "What to expect",
          es: "Qué esperar",
          vi: "Những gì sẽ diễn ra",
          ko: "예상되는 과정",
          ar: "ما يمكن توقعه",
        },
        paragraphs: [
          {
            en: "If you have a colonoscopy, you will receive sedation, and most patients sleep comfortably through the exam. You will need someone to drive you home, and most people return to normal activities the next day.",
            es: "Si se realiza una colonoscopia, recibirá sedación, y la mayoría de los pacientes duerme cómodamente durante todo el examen. Necesitará que alguien le lleve a casa, y la mayoría de las personas retoma sus actividades normales al día siguiente.",
            vi: "Nếu nội soi đại tràng, quý vị sẽ được dùng thuốc an thần, và hầu hết bệnh nhân ngủ thoải mái trong suốt quá trình. Quý vị sẽ cần người chở về nhà, và hầu hết mọi người trở lại sinh hoạt bình thường vào ngày hôm sau.",
            ko: "대장내시경 검사를 받는 경우 진정제를 투여받으며, 대부분의 환자분은 검사 내내 편안하게 주무십니다. 검사 후에는 집까지 운전해 줄 사람이 필요하고, 대부분 다음 날이면 평소 활동으로 돌아갑니다.",
            ar: "إذا خضعت لتنظير القولون فستتلقى مهدئًا، وينام معظم المرضى بارتياح طوال الفحص. ستحتاج إلى من يقلك إلى المنزل، ويعود معظم الأشخاص إلى أنشطتهم المعتادة في اليوم التالي.",
          },
          {
            en: "Your doctor will explain the findings, how often you should be screened going forward, and any follow-up you need. If a stool test comes back positive, try not to be alarmed: it means a colonoscopy is needed to find the cause, which is often something other than cancer.",
            es: "Su médico le explicará los hallazgos, con qué frecuencia debe hacerse pruebas en adelante y el seguimiento que necesite. Si una prueba de heces resulta positiva, procure no alarmarse: significa que se necesita una colonoscopia para encontrar la causa, que muchas veces es algo distinto al cáncer.",
            vi: "Bác sĩ sẽ giải thích kết quả, tần suất quý vị nên tầm soát về sau và những theo dõi cần thiết. Nếu xét nghiệm phân cho kết quả dương tính, quý vị đừng quá lo lắng: điều đó có nghĩa là cần nội soi đại tràng để tìm nguyên nhân, mà nguyên nhân thường là điều gì đó không phải ung thư.",
            ko: "의사가 검사 결과와 앞으로 얼마나 자주 검진을 받아야 하는지, 필요한 추적 관리에 대해 설명해 드립니다. 대변 검사에서 양성이 나오더라도 너무 놀라지 마십시오. 원인을 찾기 위해 대장내시경 검사가 필요하다는 뜻이며, 그 원인은 암이 아닌 경우가 많습니다.",
            ar: "سيشرح لك طبيبك النتائج، وعدد مرات الفحص التي تحتاجها مستقبلًا، وأي متابعة لازمة. وإذا جاءت نتيجة فحص البراز إيجابية فحاول ألا تنزعج: فهذا يعني أن تنظير القولون ضروري لمعرفة السبب، وغالبًا ما يكون السبب شيئًا آخر غير السرطان.",
          },
        ],
      },
    ],
    relatedDocId: "info-colorectal-cancer",
  },
  {
    slug: "upper-endoscopy",
    legacyId: "48150",
    group: "procedures",
    title: {
      en: "Understanding Upper Endoscopy",
      es: "Entienda la endoscopia superior",
      vi: "Tìm hiểu về nội soi tiêu hóa trên",
      ko: "상부내시경 검사의 이해",
      ar: "فهم التنظير العلوي",
    },
    summary: {
      en: "A short, sedated exam that lets your gastroenterologist see the esophagus, stomach, and duodenum, and take samples or treat certain problems during the same visit.",
      es: "Un examen breve, con sedación, que permite a su gastroenterólogo ver el esófago, el estómago y el duodeno, y tomar muestras o tratar ciertos problemas en la misma visita.",
      vi: "Một cuộc kiểm tra ngắn, có dùng thuốc an thần, cho phép bác sĩ chuyên khoa tiêu hóa quan sát thực quản, dạ dày và tá tràng, đồng thời lấy mẫu hoặc điều trị một số vấn đề ngay trong cùng buổi khám.",
      ko: "진정 상태에서 짧게 진행되는 검사로, 소화기내과 전문의가 식도, 위, 십이지장을 관찰하고 같은 방문에서 검체를 채취하거나 특정 문제를 치료할 수 있습니다.",
      ar: "فحص قصير تحت التهدئة يتيح لطبيب الجهاز الهضمي رؤية المريء والمعدة والاثني عشر، وأخذ عينات أو علاج بعض المشكلات خلال الزيارة نفسها.",
    },
    sections: [
      {
        paragraphs: [
          {
            en: "An upper endoscopy, often called an EGD (short for esophagogastroduodenoscopy), is an exam of the upper digestive tract: the esophagus, the stomach, and the duodenum, the first stretch of the small intestine. Your gastroenterologist guides a thin, flexible tube with a light and a tiny camera through your mouth and watches the images on a video monitor.",
            es: "La endoscopia superior, a menudo llamada EGD (abreviatura de esofagogastroduodenoscopia), es un examen del tracto digestivo superior: el esófago, el estómago y el duodeno, la primera porción del intestino delgado. Su gastroenterólogo guía por la boca un tubo delgado y flexible con luz y una pequeña cámara, y observa las imágenes en un monitor.",
            vi: "Nội soi tiêu hóa trên, thường được gọi là EGD (viết tắt của nội soi thực quản – dạ dày – tá tràng), là một cuộc kiểm tra đường tiêu hóa trên: thực quản, dạ dày và tá tràng, đoạn đầu của ruột non. Bác sĩ chuyên khoa tiêu hóa đưa một ống mềm, mảnh có đèn và camera nhỏ qua miệng của quý vị và quan sát hình ảnh trên màn hình.",
            ko: "상부내시경 검사는 흔히 EGD(식도위십이지장내시경의 약자)라고 불리며, 상부 소화관, 즉 식도, 위, 그리고 소장의 첫 부분인 십이지장을 살펴보는 검사입니다. 소화기내과 전문의가 조명과 소형 카메라가 달린 가늘고 유연한 관을 입을 통해 넣고 모니터로 영상을 관찰합니다.",
            ar: "التنظير العلوي، الذي يُسمى غالبًا EGD (اختصارًا لتنظير المريء والمعدة والاثني عشر)، هو فحص للجهاز الهضمي العلوي: المريء والمعدة والاثني عشر، وهو الجزء الأول من الأمعاء الدقيقة. يُدخل طبيب الجهاز الهضمي أنبوبًا رفيعًا مرنًا مزودًا بضوء وكاميرا صغيرة عبر فمك ويشاهد الصور على شاشة فيديو.",
          },
          {
            en: "Beyond simply looking, the endoscope also lets your doctor take painless tissue samples, called biopsies, and treat certain problems during the same visit.",
            es: "Además de observar, el endoscopio también permite a su médico tomar muestras de tejido sin dolor, llamadas biopsias, y tratar ciertos problemas en la misma visita.",
            vi: "Ngoài việc quan sát, ống nội soi còn cho phép bác sĩ lấy các mẫu mô không gây đau, gọi là sinh thiết, và điều trị một số vấn đề ngay trong cùng buổi khám.",
            ko: "단순히 관찰하는 것을 넘어, 내시경을 이용해 통증 없이 조직 검체(생검)를 채취하고 같은 방문에서 특정 문제를 치료할 수도 있습니다.",
            ar: "وإلى جانب المشاهدة، يتيح المنظار لطبيبك أخذ عينات نسيجية غير مؤلمة تُسمى الخزعات، وعلاج بعض المشكلات خلال الزيارة نفسها.",
          },
        ],
      },
      {
        heading: {
          en: "Why your gastroenterologist may recommend it",
          es: "Por qué su gastroenterólogo puede recomendarla",
          vi: "Vì sao bác sĩ chuyên khoa tiêu hóa có thể đề nghị thực hiện",
          ko: "소화기내과 전문의가 권하는 이유",
          ar: "لماذا قد يوصي به طبيب الجهاز الهضمي",
        },
        paragraphs: [
          {
            en: "Upper endoscopy helps explain symptoms such as persistent heartburn, difficulty or pain when swallowing, ongoing nausea or vomiting, upper abdominal pain, or unexplained weight loss or anemia. It is also used to keep watch on known conditions, such as ulcers or Barrett's esophagus.",
            es: "La endoscopia superior ayuda a explicar síntomas como acidez persistente, dificultad o dolor al tragar, náuseas o vómitos continuos, dolor en la parte alta del abdomen, o pérdida de peso o anemia sin explicación. También se usa para vigilar condiciones ya conocidas, como úlceras o el esófago de Barrett.",
            vi: "Nội soi tiêu hóa trên giúp tìm nguyên nhân của các triệu chứng như ợ nóng kéo dài, khó nuốt hoặc đau khi nuốt, buồn nôn hoặc nôn liên tục, đau vùng bụng trên, hoặc sụt cân hay thiếu máu không rõ nguyên nhân. Phương pháp này cũng được dùng để theo dõi các bệnh đã biết, chẳng hạn như loét hoặc thực quản Barrett.",
            ko: "상부내시경 검사는 지속되는 속쓰림, 삼킬 때의 어려움이나 통증, 계속되는 메스꺼움이나 구토, 상복부 통증, 원인 불명의 체중 감소나 빈혈 같은 증상의 원인을 밝히는 데 도움이 됩니다. 또한 궤양이나 바렛 식도처럼 이미 알고 있는 질환을 지켜보는 데도 사용됩니다.",
            ar: "يساعد التنظير العلوي في تفسير أعراض مثل حرقة المعدة المستمرة، وصعوبة البلع أو الألم عنده، والغثيان أو القيء المتواصل، وألم أعلى البطن، أو فقدان الوزن أو فقر الدم غير المبرر. كما يُستخدم لمراقبة حالات معروفة مثل القرحات أو مريء باريت.",
          },
          {
            en: "The same exam can treat some problems on the spot; for example, gently widening a narrowed esophagus, stopping a bleeding site, or removing something that was swallowed.",
            es: "El mismo examen puede tratar algunos problemas en el momento; por ejemplo, ensanchar con suavidad un esófago estrechado, detener un punto de sangrado o retirar un objeto tragado.",
            vi: "Chính cuộc kiểm tra này cũng có thể điều trị một số vấn đề ngay tại chỗ; ví dụ, nong nhẹ nhàng đoạn thực quản bị hẹp, cầm máu tại điểm chảy máu, hoặc lấy ra dị vật đã nuốt phải.",
            ko: "같은 검사로 일부 문제를 그 자리에서 치료할 수도 있습니다. 예를 들어 좁아진 식도를 부드럽게 넓히거나, 출혈 부위를 지혈하거나, 삼킨 이물질을 제거할 수 있습니다.",
            ar: "ويمكن للفحص نفسه علاج بعض المشكلات في الحال؛ مثل توسيع المريء الضيق برفق، أو إيقاف النزيف في موضعه، أو إخراج جسم تم ابتلاعه.",
          },
        ],
      },
      {
        heading: {
          en: "How to prepare",
          es: "Cómo prepararse",
          vi: "Cách chuẩn bị",
          ko: "준비 방법",
          ar: "كيف تستعد",
        },
        paragraphs: [
          {
            en: "Your stomach needs to be empty, so you will be asked not to eat or drink for several hours beforehand; your instructions will list the exact times. Tell your care team about all the medicines you take, especially blood thinners and diabetes medicines, and arrange for someone to drive you home, since you will receive sedation.",
            es: "El estómago debe estar vacío, así que se le pedirá no comer ni beber durante varias horas antes; sus instrucciones indicarán los horarios exactos. Informe a su equipo de atención sobre todos los medicamentos que toma, en especial anticoagulantes y medicamentos para la diabetes, y organice que alguien le lleve a casa, ya que recibirá sedación.",
            vi: "Dạ dày cần trống, nên quý vị sẽ được yêu cầu không ăn uống trong vài giờ trước đó; hướng dẫn của quý vị sẽ ghi rõ các mốc giờ chính xác. Hãy cho đội ngũ chăm sóc biết tất cả các thuốc quý vị đang dùng, đặc biệt là thuốc chống đông máu và thuốc tiểu đường, và sắp xếp người chở quý vị về nhà, vì quý vị sẽ được dùng thuốc an thần.",
            ko: "위가 비어 있어야 하므로 검사 전 몇 시간 동안 먹거나 마시지 않도록 안내받으며, 정확한 시간은 안내문에 적혀 있습니다. 복용 중인 모든 약, 특히 항응고제와 당뇨병 약을 진료팀에 알리시고, 진정제를 투여받으므로 집까지 운전해 줄 사람을 미리 정해 두십시오.",
            ar: "يجب أن تكون معدتك فارغة، لذا سيُطلب منك الامتناع عن الأكل والشرب لعدة ساعات قبل الفحص؛ وستحدد تعليماتك الأوقات الدقيقة. أخبر فريق الرعاية بجميع الأدوية التي تتناولها، وخاصة مميعات الدم وأدوية السكري، ورتب من يقلك إلى المنزل لأنك ستتلقى مهدئًا.",
          },
        ],
      },
      {
        heading: {
          en: "During the procedure",
          es: "Durante el procedimiento",
          vi: "Trong khi làm thủ thuật",
          ko: "시술 중",
          ar: "أثناء الإجراء",
        },
        paragraphs: [
          {
            en: "Medicine given through a small IV keeps you relaxed and drowsy, and many patients sleep through the exam entirely. A plastic mouthguard protects your teeth, and the tube does not interfere with your breathing.",
            es: "Un medicamento administrado por una vía intravenosa le mantiene relajado y somnoliento, y muchos pacientes duermen durante todo el examen. Un protector bucal de plástico cuida sus dientes, y el tubo no interfiere con la respiración.",
            vi: "Thuốc truyền qua một đường tĩnh mạch nhỏ giúp quý vị thư giãn và buồn ngủ, và nhiều bệnh nhân ngủ suốt cuộc kiểm tra. Một dụng cụ ngậm bằng nhựa bảo vệ răng của quý vị, và ống nội soi không cản trở hô hấp.",
            ko: "가는 정맥주사로 투여되는 약이 몸을 이완시키고 졸리게 하며, 많은 환자분이 검사 내내 주무십니다. 플라스틱 마우스가드가 치아를 보호하고, 내시경 관은 호흡을 방해하지 않습니다.",
            ar: "يبقيك دواء يُعطى عبر وريد صغير مسترخيًا وناعسًا، وينام كثير من المرضى طوال الفحص. وتحمي واقية فم بلاستيكية أسنانك، ولا يعيق الأنبوب تنفسك.",
          },
          {
            en: "The exam itself usually takes less than half an hour, and you will not feel it if biopsies are taken.",
            es: "El examen en sí suele durar menos de media hora, y usted no sentirá nada si se toman biopsias.",
            vi: "Bản thân cuộc kiểm tra thường kéo dài chưa đến nửa giờ, và quý vị sẽ không cảm thấy gì nếu có lấy sinh thiết.",
            ko: "검사 자체는 대개 30분이 채 걸리지 않으며, 생검을 하더라도 느끼지 못합니다.",
            ar: "يستغرق الفحص نفسه عادة أقل من نصف ساعة، ولن تشعر بأخذ الخزعات إن أُخذت.",
          },
        ],
      },
      {
        heading: {
          en: "Afterward",
          es: "Después del procedimiento",
          vi: "Sau thủ thuật",
          ko: "시술 후",
          ar: "بعد الإجراء",
        },
        paragraphs: [
          {
            en: "You will rest in a recovery area until the sedation wears off. A mildly sore throat or a bloated feeling is common and fades quickly. Plan to take the rest of the day off from driving, work, and important decisions.",
            es: "Descansará en un área de recuperación hasta que pase el efecto de la sedación. Es común tener la garganta un poco irritada o sensación de inflamación, y desaparece pronto. Planee no conducir, no trabajar y no tomar decisiones importantes durante el resto del día.",
            vi: "Quý vị sẽ nghỉ tại khu hồi tỉnh cho đến khi hết tác dụng của thuốc an thần. Đau họng nhẹ hoặc cảm giác đầy hơi là điều thường gặp và sẽ hết nhanh. Hãy dự định không lái xe, không làm việc và không đưa ra các quyết định quan trọng trong phần còn lại của ngày.",
            ko: "진정 효과가 사라질 때까지 회복 구역에서 쉬게 됩니다. 목이 약간 아프거나 더부룩한 느낌은 흔하며 금방 사라집니다. 그날 하루는 운전, 업무, 중요한 결정을 하지 않도록 계획하십시오.",
            ar: "سترتاح في منطقة الإفاقة حتى يزول مفعول التهدئة. ومن الشائع الشعور بألم خفيف في الحلق أو بالانتفاخ، ويزول سريعًا. خطط للامتناع عن القيادة والعمل واتخاذ القرارات المهمة بقية اليوم.",
          },
          {
            en: "Your doctor will usually share the initial findings before you leave; biopsy results take a few more days. Your care team will tell you when to resume eating and your regular medicines, and which symptoms should prompt you to contact them.",
            es: "Por lo general, su médico le comentará los hallazgos iniciales antes de que se vaya; los resultados de las biopsias tardan unos días más. Su equipo de atención le indicará cuándo volver a comer y a tomar sus medicamentos habituales, y qué síntomas deben motivarle a comunicarse con ellos.",
            vi: "Bác sĩ thường sẽ cho quý vị biết các nhận định ban đầu trước khi quý vị ra về; kết quả sinh thiết cần thêm vài ngày. Đội ngũ chăm sóc sẽ cho quý vị biết khi nào có thể ăn uống trở lại và dùng lại các thuốc thường ngày, cũng như những triệu chứng nào cần báo ngay cho họ.",
            ko: "대개 귀가 전에 의사가 초기 소견을 알려 드리며, 생검 결과는 며칠 더 걸립니다. 진료팀이 언제부터 식사와 평소 복용약을 다시 시작할지, 어떤 증상이 있으면 연락해야 하는지 알려 드립니다.",
            ar: "عادة ما يطلعك طبيبك على النتائج الأولية قبل مغادرتك؛ أما نتائج الخزعات فتستغرق بضعة أيام إضافية. وسيخبرك فريق الرعاية بموعد استئناف الأكل وتناول أدويتك المعتادة، وبالأعراض التي تستدعي الاتصال بهم.",
          },
        ],
      },
    ],
  },
  {
    slug: "endoscopic-ultrasonography",
    legacyId: "48151",
    group: "procedures",
    title: {
      en: "Understanding Endoscopic Ultrasonography",
      es: "Entienda el ultrasonido endoscópico",
      vi: "Tìm hiểu về siêu âm nội soi",
      ko: "내시경초음파 검사의 이해",
      ar: "فهم التصوير بالموجات فوق الصوتية بالمنظار",
    },
    summary: {
      en: "EUS combines an endoscope with a tiny ultrasound probe to see beneath the lining of the digestive tract and into nearby organs such as the pancreas, and to guide precise tissue sampling.",
      es: "El EUS combina un endoscopio con una pequeña sonda de ultrasonido para ver debajo del revestimiento del tracto digestivo y hacia órganos cercanos como el páncreas, y para guiar una toma de muestras precisa.",
      vi: "EUS kết hợp ống nội soi với một đầu dò siêu âm nhỏ để quan sát bên dưới lớp niêm mạc của đường tiêu hóa và các cơ quan lân cận như tụy, đồng thời hướng dẫn lấy mẫu mô một cách chính xác.",
      ko: "EUS는 내시경에 소형 초음파 탐촉자를 결합하여 소화관 점막 아래와 췌장 같은 인접 장기를 관찰하고, 정밀한 조직 채취를 유도하는 검사입니다.",
      ar: "يجمع فحص EUS بين المنظار ومسبار صغير للموجات فوق الصوتية لرؤية ما تحت بطانة الجهاز الهضمي وداخل الأعضاء المجاورة مثل البنكرياس، ولتوجيه أخذ عينات نسيجية بدقة.",
    },
    sections: [
      {
        paragraphs: [
          {
            en: "Endoscopic ultrasonography, usually called EUS, pairs a flexible endoscope with a miniature ultrasound probe at its tip. While a standard endoscope shows the surface lining of the digestive tract, the ultrasound adds a view beneath that surface: through the layers of the wall and into neighboring organs such as the pancreas, bile ducts, gallbladder, liver, and nearby lymph nodes.",
            es: "La ultrasonografía endoscópica, generalmente llamada EUS por sus siglas en inglés, une un endoscopio flexible con una sonda de ultrasonido en miniatura en la punta. Mientras que un endoscopio común muestra la superficie del revestimiento del tracto digestivo, el ultrasonido agrega una vista por debajo de esa superficie: a través de las capas de la pared y hacia órganos vecinos como el páncreas, las vías biliares, la vesícula, el hígado y los ganglios linfáticos cercanos.",
            vi: "Siêu âm nội soi, thường gọi là EUS, kết hợp ống nội soi mềm với một đầu dò siêu âm thu nhỏ ở đầu ống. Trong khi ống nội soi thông thường chỉ cho thấy bề mặt niêm mạc của đường tiêu hóa, siêu âm bổ sung góc nhìn bên dưới bề mặt đó: xuyên qua các lớp của thành ống tiêu hóa và vào các cơ quan lân cận như tụy, đường mật, túi mật, gan và các hạch bạch huyết gần đó.",
            ko: "내시경초음파 검사(흔히 EUS라고 함)는 유연한 내시경 끝에 소형 초음파 탐촉자를 결합한 검사입니다. 일반 내시경이 소화관 표면의 점막을 보여 주는 반면, 초음파는 그 표면 아래, 즉 소화관 벽의 층들을 지나 췌장, 담관, 담낭, 간, 주변 림프절 같은 인접 장기까지 볼 수 있게 해 줍니다.",
            ar: "يجمع التصوير بالموجات فوق الصوتية بالمنظار، الذي يُعرف عادة باسم EUS، بين منظار مرن ومسبار مصغر للموجات فوق الصوتية في طرفه. وبينما يُظهر المنظار العادي سطح بطانة الجهاز الهضمي، تضيف الموجات فوق الصوتية رؤية لما تحت ذلك السطح: عبر طبقات الجدار وإلى الأعضاء المجاورة مثل البنكرياس والقنوات الصفراوية والمرارة والكبد والعقد اللمفاوية القريبة.",
          },
          {
            en: "Because it shows areas that ordinary endoscopy and many scans cannot capture in fine detail, EUS often answers questions that other tests leave open.",
            es: "Como muestra zonas que la endoscopia común y muchos estudios de imagen no captan con detalle fino, el EUS a menudo responde preguntas que otras pruebas dejan abiertas.",
            vi: "Vì cho thấy những vùng mà nội soi thông thường và nhiều phương pháp chụp chiếu không ghi nhận được một cách chi tiết, EUS thường trả lời được những câu hỏi mà các xét nghiệm khác còn bỏ ngỏ.",
            ko: "일반 내시경이나 여러 영상 검사로는 세밀하게 담아내기 어려운 부위를 보여 주기 때문에, EUS는 다른 검사들이 해결하지 못한 의문에 답을 주는 경우가 많습니다.",
            ar: "ولأنه يُظهر مناطق لا يستطيع التنظير العادي وكثير من الفحوص التصويرية التقاطها بتفصيل دقيق، كثيرًا ما يجيب فحص EUS عن أسئلة تتركها الفحوص الأخرى دون إجابة.",
          },
        ],
      },
      {
        heading: {
          en: "Why it is recommended",
          es: "Por qué se recomienda",
          vi: "Vì sao được đề nghị thực hiện",
          ko: "권장되는 이유",
          ar: "لماذا يوصى به",
        },
        paragraphs: [
          {
            en: "Your gastroenterologist may suggest EUS to take a closer look at something found on a CT scan or other imaging, to evaluate cysts or masses in the pancreas, to search for stones in the bile duct, or to examine a lump beneath the lining of the esophagus, stomach, or rectum.",
            es: "Su gastroenterólogo puede sugerir un EUS para observar de cerca algo detectado en una tomografía u otro estudio de imagen, para evaluar quistes o masas en el páncreas, para buscar cálculos en la vía biliar o para examinar un bulto debajo del revestimiento del esófago, el estómago o el recto.",
            vi: "Bác sĩ chuyên khoa tiêu hóa có thể đề nghị EUS để xem kỹ hơn một bất thường phát hiện trên phim CT hoặc chẩn đoán hình ảnh khác, để đánh giá nang hoặc khối u ở tụy, để tìm sỏi trong ống mật, hoặc để kiểm tra một khối u nằm dưới lớp niêm mạc của thực quản, dạ dày hay trực tràng.",
            ko: "소화기내과 전문의는 CT나 다른 영상 검사에서 발견된 것을 더 자세히 보기 위해, 췌장의 낭종이나 종괴를 평가하기 위해, 담관의 결석을 찾기 위해, 또는 식도, 위, 직장의 점막 아래에 있는 혹을 검사하기 위해 EUS를 권할 수 있습니다.",
            ar: "قد يقترح طبيب الجهاز الهضمي إجراء EUS لإلقاء نظرة أدق على شيء ظهر في الأشعة المقطعية أو تصوير آخر، أو لتقييم أكياس أو كتل في البنكرياس، أو للبحث عن حصوات في القناة الصفراوية، أو لفحص ورم تحت بطانة المريء أو المعدة أو المستقيم.",
          },
          {
            en: "EUS also helps show how deep an abnormality goes, which guides treatment planning. When a tissue sample is needed, the doctor can pass a very fine needle through the scope, guided by the ultrasound image, often avoiding a more invasive procedure.",
            es: "El EUS también ayuda a mostrar qué tan profunda es una anomalía, lo que orienta el plan de tratamiento. Cuando se necesita una muestra de tejido, el médico puede pasar una aguja muy fina a través del endoscopio, guiada por la imagen de ultrasonido, evitando muchas veces un procedimiento más invasivo.",
            vi: "EUS cũng giúp cho thấy mức độ ăn sâu của một bất thường, từ đó định hướng kế hoạch điều trị. Khi cần lấy mẫu mô, bác sĩ có thể luồn một cây kim rất mảnh qua ống nội soi, dưới sự hướng dẫn của hình ảnh siêu âm, và nhờ đó thường tránh được một thủ thuật xâm lấn hơn.",
            ko: "EUS는 병변이 얼마나 깊이 침범했는지 보여 주어 치료 계획을 세우는 데도 도움이 됩니다. 조직 검체가 필요한 경우, 의사가 초음파 영상의 유도에 따라 내시경을 통해 아주 가는 바늘을 넣어 채취할 수 있어, 더 침습적인 시술을 피할 수 있는 경우가 많습니다.",
            ar: "يساعد فحص EUS أيضًا في إظهار مدى عمق أي تغير غير طبيعي، وهو ما يوجه خطة العلاج. وعند الحاجة إلى عينة نسيجية، يمكن للطبيب تمرير إبرة رفيعة جدًا عبر المنظار بتوجيه من صورة الموجات فوق الصوتية، متجنبًا في كثير من الأحيان إجراءً أكثر توغلًا.",
          },
        ],
      },
      {
        heading: {
          en: "How to prepare",
          es: "Cómo prepararse",
          vi: "Cách chuẩn bị",
          ko: "준비 방법",
          ar: "كيف تستعد",
        },
        paragraphs: [
          {
            en: "For an upper EUS your stomach must be empty, so you will not eat or drink for several hours beforehand. If the rectum is the area being examined, you may be asked to use an enema or a light prep. Review your medicines with your care team, especially blood thinners, since a needle sample may be taken, and arrange a ride home.",
            es: "Para un EUS superior el estómago debe estar vacío, así que no comerá ni beberá durante varias horas antes. Si la zona a examinar es el recto, es posible que se le pida usar un enema o una preparación ligera. Revise sus medicamentos con su equipo de atención, en especial los anticoagulantes, ya que podría tomarse una muestra con aguja, y organice quién le llevará a casa.",
            vi: "Với EUS đường tiêu hóa trên, dạ dày phải trống, nên quý vị sẽ không ăn uống trong vài giờ trước đó. Nếu vùng cần kiểm tra là trực tràng, quý vị có thể được yêu cầu thụt tháo hoặc chuẩn bị ruột nhẹ. Hãy cùng đội ngũ chăm sóc rà soát các thuốc đang dùng, đặc biệt là thuốc chống đông máu, vì có thể sẽ lấy mẫu bằng kim, và sắp xếp người chở quý vị về nhà.",
            ko: "상부 EUS의 경우 위가 비어 있어야 하므로 검사 전 몇 시간 동안 먹거나 마시지 않습니다. 직장을 검사하는 경우에는 관장이나 가벼운 장 정결을 하도록 안내받을 수 있습니다. 바늘로 검체를 채취할 수 있으므로 복용 중인 약, 특히 항응고제를 진료팀과 함께 확인하고, 집까지 태워다 줄 사람을 준비하십시오.",
            ar: "في فحص EUS العلوي يجب أن تكون معدتك فارغة، لذا ستمتنع عن الأكل والشرب لعدة ساعات قبله. وإذا كان المستقيم هو المنطقة المراد فحصها، فقد يُطلب منك استخدام حقنة شرجية أو تحضير خفيف. راجع أدويتك مع فريق الرعاية، وخاصة مميعات الدم، إذ قد تؤخذ عينة بالإبرة، ورتب من يوصلك إلى المنزل.",
          },
        ],
      },
      {
        heading: {
          en: "During the procedure",
          es: "Durante el procedimiento",
          vi: "Trong khi làm thủ thuật",
          ko: "시술 중",
          ar: "أثناء الإجراء",
        },
        paragraphs: [
          {
            en: "You will receive sedation through an IV, and most patients remember little or nothing of the exam. The endoscope is passed gently through the mouth, or the rectum, depending on the area being studied, while your doctor watches the ultrasound images. Any needle sampling happens while you are sedated, so you will not feel it. Most exams are finished within an hour.",
            es: "Recibirá sedación por vía intravenosa, y la mayoría de los pacientes recuerda poco o nada del examen. El endoscopio se pasa con suavidad por la boca, o por el recto, según la zona a estudiar, mientras su médico observa las imágenes de ultrasonido. Cualquier toma de muestra con aguja ocurre mientras usted está sedado, así que no la sentirá. La mayoría de los exámenes termina en menos de una hora.",
            vi: "Quý vị sẽ được truyền thuốc an thần qua đường tĩnh mạch, và hầu hết bệnh nhân nhớ rất ít hoặc không nhớ gì về cuộc kiểm tra. Ống nội soi được đưa nhẹ nhàng qua miệng, hoặc qua trực tràng, tùy vùng cần khảo sát, trong khi bác sĩ quan sát hình ảnh siêu âm. Mọi thao tác lấy mẫu bằng kim đều diễn ra khi quý vị đang được an thần, nên quý vị sẽ không cảm thấy gì. Hầu hết các cuộc kiểm tra hoàn tất trong vòng một giờ.",
            ko: "정맥주사로 진정제를 투여받으며, 대부분의 환자분은 검사에 대해 거의 또는 전혀 기억하지 못합니다. 검사 부위에 따라 내시경을 입이나 직장을 통해 부드럽게 넣고, 의사가 초음파 영상을 관찰합니다. 바늘을 이용한 검체 채취는 진정 상태에서 이루어지므로 느끼지 못합니다. 대부분의 검사는 한 시간 이내에 끝납니다.",
            ar: "ستتلقى مهدئًا عبر الوريد، ولا يتذكر معظم المرضى من الفحص إلا القليل أو لا شيء. يُمرر المنظار برفق عبر الفم أو المستقيم حسب المنطقة المراد دراستها، بينما يراقب طبيبك صور الموجات فوق الصوتية. وتُؤخذ أي عينات بالإبرة وأنت تحت التهدئة، فلن تشعر بها. وتنتهي معظم الفحوص في أقل من ساعة.",
          },
        ],
      },
      {
        heading: {
          en: "Afterward",
          es: "Después del procedimiento",
          vi: "Sau thủ thuật",
          ko: "시술 후",
          ar: "بعد الإجراء",
        },
        paragraphs: [
          {
            en: "After a short recovery you can usually go home the same day, perhaps with a mild sore throat or some bloating that settles on its own. Do not drive for the rest of the day.",
            es: "Tras una recuperación breve, por lo general puede irse a casa el mismo día, quizá con la garganta levemente irritada o algo de inflamación que se alivia sola. No conduzca durante el resto del día.",
            vi: "Sau một thời gian hồi tỉnh ngắn, quý vị thường có thể về nhà trong ngày, có thể hơi đau họng nhẹ hoặc đầy hơi một chút và sẽ tự hết. Không lái xe trong phần còn lại của ngày.",
            ko: "짧은 회복 후 대개 당일 귀가할 수 있으며, 목이 약간 아프거나 더부룩할 수 있지만 저절로 가라앉습니다. 그날 하루는 운전하지 마십시오.",
            ar: "بعد فترة إفاقة قصيرة يمكنك عادة العودة إلى المنزل في اليوم نفسه، ربما مع ألم خفيف في الحلق أو بعض الانتفاخ الذي يزول من تلقاء نفسه. لا تقُد السيارة بقية اليوم.",
          },
          {
            en: "Your doctor will go over the initial images with you; results from any tissue samples take several days. Your care team will explain the findings and what, if anything, comes next.",
            es: "Su médico revisará con usted las imágenes iniciales; los resultados de las muestras de tejido tardan varios días. Su equipo de atención le explicará los hallazgos y los pasos a seguir, si los hay.",
            vi: "Bác sĩ sẽ xem qua các hình ảnh ban đầu cùng quý vị; kết quả của các mẫu mô cần vài ngày. Đội ngũ chăm sóc sẽ giải thích các phát hiện và những bước tiếp theo, nếu có.",
            ko: "의사가 초기 영상을 함께 검토해 드리며, 조직 검체 결과는 며칠이 걸립니다. 진료팀이 소견과 그다음 단계(있는 경우)를 설명해 드립니다.",
            ar: "سيراجع طبيبك معك الصور الأولية؛ أما نتائج أي عينات نسيجية فتستغرق عدة أيام. وسيشرح لك فريق الرعاية النتائج وما يلي ذلك من خطوات، إن وُجدت.",
          },
        ],
      },
    ],
  },
  {
    slug: "colonoscopy",
    legacyId: "48155",
    group: "procedures",
    title: {
      en: "Understanding Colonoscopy",
      es: "Entienda la colonoscopia",
      vi: "Tìm hiểu về nội soi đại tràng",
      ko: "대장내시경 검사의 이해",
      ar: "فهم تنظير القولون",
    },
    summary: {
      en: "The exam that lets your gastroenterologist inspect the entire colon and remove polyps in the same visit — the most complete way to screen for colorectal cancer.",
      es: "El examen que permite a su gastroenterólogo revisar todo el colon y extirpar pólipos en la misma visita: la forma más completa de detectar el cáncer colorrectal.",
      vi: "Cuộc kiểm tra cho phép bác sĩ chuyên khoa tiêu hóa quan sát toàn bộ đại tràng và cắt polyp ngay trong cùng buổi khám — cách tầm soát ung thư đại trực tràng toàn diện nhất.",
      ko: "소화기내과 전문의가 대장 전체를 살펴보고 같은 방문에서 용종을 제거할 수 있는 검사로, 대장암을 검진하는 가장 완전한 방법입니다.",
      ar: "الفحص الذي يتيح لطبيب الجهاز الهضمي معاينة القولون بأكمله واستئصال السلائل في الزيارة نفسها — وهو الطريقة الأكثر شمولًا للكشف المبكر عن سرطان القولون والمستقيم.",
    },
    sections: [
      {
        paragraphs: [
          {
            en: "A colonoscopy is an exam of the rectum and the entire colon, or large intestine. Your gastroenterologist uses a colonoscope, a thin and flexible tube with a light and a camera, to inspect the lining of the colon on a video monitor.",
            es: "La colonoscopia es un examen del recto y de todo el colon, o intestino grueso. Su gastroenterólogo usa un colonoscopio, un tubo delgado y flexible con luz y cámara, para revisar el revestimiento del colon en un monitor.",
            vi: "Nội soi đại tràng là cuộc kiểm tra trực tràng và toàn bộ đại tràng, tức ruột già. Bác sĩ chuyên khoa tiêu hóa dùng ống soi đại tràng, một ống mềm, mảnh có đèn và camera, để quan sát lớp niêm mạc của đại tràng trên màn hình.",
            ko: "대장내시경 검사는 직장과 대장(큰창자) 전체를 살펴보는 검사입니다. 소화기내과 전문의가 조명과 카메라가 달린 가늘고 유연한 관인 대장내시경을 사용해 모니터로 대장 점막을 살펴봅니다.",
            ar: "تنظير القولون هو فحص للمستقيم والقولون بأكمله، أي الأمعاء الغليظة. يستخدم طبيب الجهاز الهضمي منظار القولون، وهو أنبوب رفيع مرن مزود بضوء وكاميرا، لمعاينة بطانة القولون على شاشة فيديو.",
          },
          {
            en: "It is the one screening test that can both find and fix: if polyps are discovered, they are usually removed during the very same exam, before they have a chance to turn into cancer.",
            es: "Es la prueba de detección que puede encontrar y a la vez resolver: si se descubren pólipos, por lo general se extirpan durante el mismo examen, antes de que tengan oportunidad de convertirse en cáncer.",
            vi: "Đây là xét nghiệm tầm soát duy nhất vừa phát hiện vừa xử lý được: nếu tìm thấy polyp, chúng thường được cắt bỏ ngay trong chính cuộc kiểm tra đó, trước khi có cơ hội chuyển thành ung thư.",
            ko: "발견과 치료를 동시에 할 수 있는 유일한 검진 검사입니다. 용종이 발견되면 암으로 변할 기회를 갖기 전에 대개 바로 그 검사 중에 제거합니다.",
            ar: "وهو فحص الكشف المبكر الوحيد القادر على الاكتشاف والعلاج معًا: فإذا عُثر على سلائل، تُستأصل عادة خلال الفحص نفسه، قبل أن تسنح لها فرصة التحول إلى سرطان.",
          },
        ],
      },
      {
        heading: {
          en: "Why your gastroenterologist recommends it",
          es: "Por qué la recomienda su gastroenterólogo",
          vi: "Vì sao bác sĩ chuyên khoa tiêu hóa đề nghị thực hiện",
          ko: "소화기내과 전문의가 권하는 이유",
          ar: "لماذا يوصي به طبيب الجهاز الهضمي",
        },
        paragraphs: [
          {
            en: "The most common reason is colorectal cancer screening. Most colorectal cancers begin as polyps, and removing polyps early is the best protection available.",
            es: "La razón más común es la detección del cáncer colorrectal. La mayoría de estos cánceres comienza como pólipos, y extirparlos a tiempo es la mejor protección disponible.",
            vi: "Lý do phổ biến nhất là tầm soát ung thư đại trực tràng. Hầu hết ung thư đại trực tràng bắt đầu từ polyp, và cắt bỏ polyp sớm là biện pháp bảo vệ tốt nhất hiện có.",
            ko: "가장 흔한 이유는 대장암 검진입니다. 대부분의 대장암은 용종에서 시작하며, 용종을 일찍 제거하는 것이 현재 가능한 가장 좋은 예방책입니다.",
            ar: "السبب الأكثر شيوعًا هو الكشف المبكر عن سرطان القولون والمستقيم. تبدأ معظم سرطانات القولون والمستقيم على شكل سلائل، واستئصال السلائل مبكرًا هو أفضل حماية متاحة.",
          },
          {
            en: "Colonoscopy is also used to investigate symptoms such as bleeding, a lasting change in bowel habits, chronic diarrhea, unexplained anemia, or abdominal pain, and to keep watch after previous polyps or in conditions such as inflammatory bowel disease.",
            es: "La colonoscopia también se usa para investigar síntomas como sangrado, un cambio persistente en los hábitos intestinales, diarrea crónica, anemia sin explicación o dolor abdominal, y para dar seguimiento después de pólipos previos o en condiciones como la enfermedad inflamatoria intestinal.",
            vi: "Nội soi đại tràng cũng được dùng để tìm nguyên nhân các triệu chứng như chảy máu, thay đổi kéo dài trong thói quen đi tiêu, tiêu chảy mạn tính, thiếu máu không rõ nguyên nhân hoặc đau bụng, và để theo dõi sau khi từng có polyp hoặc trong các bệnh như bệnh viêm ruột.",
            ko: "대장내시경 검사는 출혈, 지속되는 배변 습관의 변화, 만성 설사, 원인 불명의 빈혈, 복통 같은 증상의 원인을 조사하는 데에도 쓰이며, 과거에 용종이 있었던 경우나 염증성 장질환 같은 질환의 추적 관찰에도 사용됩니다.",
            ar: "يُستخدم تنظير القولون أيضًا لاستقصاء أعراض مثل النزيف، أو تغير مستمر في عادات الأمعاء، أو الإسهال المزمن، أو فقر الدم غير المبرر، أو ألم البطن، وللمتابعة بعد سلائل سابقة أو في حالات مثل داء الأمعاء الالتهابي.",
          },
        ],
      },
      {
        heading: {
          en: "Preparing for the exam",
          es: "La preparación para el examen",
          vi: "Chuẩn bị cho cuộc kiểm tra",
          ko: "검사 준비",
          ar: "الاستعداد للفحص",
        },
        paragraphs: [
          {
            en: "The colon must be completely clean for your doctor to see small polyps. Starting a few days before, you may be asked to avoid certain high-fiber foods; the day before, you will switch to clear liquids and take your prescribed prep, usually split into an evening dose and an early-morning dose.",
            es: "El colon debe estar completamente limpio para que su médico pueda ver pólipos pequeños. Desde unos días antes, es posible que se le pida evitar ciertos alimentos altos en fibra; el día anterior, pasará a líquidos claros y tomará la preparación recetada, por lo general dividida en una dosis por la noche y otra en la madrugada.",
            vi: "Đại tràng phải hoàn toàn sạch thì bác sĩ mới nhìn thấy được các polyp nhỏ. Từ vài ngày trước, quý vị có thể được yêu cầu tránh một số thực phẩm nhiều chất xơ; ngày hôm trước, quý vị sẽ chuyển sang chỉ dùng chất lỏng trong và uống thuốc chuẩn bị ruột theo toa, thường chia thành một liều buổi tối và một liều sáng sớm.",
            ko: "작은 용종까지 보려면 대장이 완전히 깨끗해야 합니다. 검사 며칠 전부터 섬유질이 많은 특정 음식을 피하라는 안내를 받을 수 있고, 전날에는 맑은 액체만 섭취하면서 처방받은 장 정결제를 복용하는데, 보통 저녁과 이른 아침 두 번에 나누어 복용합니다.",
            ar: "يجب أن يكون القولون نظيفًا تمامًا حتى يتمكن طبيبك من رؤية السلائل الصغيرة. فقبل الفحص بأيام قليلة قد يُطلب منك تجنب بعض الأطعمة الغنية بالألياف؛ وفي اليوم السابق ستنتقل إلى السوائل الصافية وتتناول محلول التحضير الموصوف، الذي يُقسم عادة إلى جرعة مسائية وجرعة في الصباح الباكر.",
          },
          {
            en: "The prep causes frequent, watery bowel movements — that means it is working. Follow every step of your instructions, and arrange for someone to drive you home.",
            es: "La preparación provoca evacuaciones frecuentes y líquidas: eso significa que está funcionando. Siga cada paso de sus instrucciones y organice que alguien le lleve a casa.",
            vi: "Thuốc chuẩn bị ruột gây đi tiêu thường xuyên, phân lỏng như nước — điều đó có nghĩa là thuốc đang có tác dụng. Hãy làm theo từng bước trong hướng dẫn, và sắp xếp người chở quý vị về nhà.",
            ko: "정결제를 복용하면 물 같은 변을 자주 보게 되는데, 이는 약이 제대로 듣고 있다는 뜻입니다. 안내문의 모든 단계를 따르시고, 집까지 태워다 줄 사람을 준비하십시오.",
            ar: "يسبب محلول التحضير تبرزًا متكررًا مائي القوام — وهذا يعني أنه يعمل كما ينبغي. اتبع كل خطوة من تعليماتك، ورتب من يقلك إلى المنزل.",
          },
        ],
      },
      {
        heading: {
          en: "During the procedure",
          es: "Durante el procedimiento",
          vi: "Trong khi làm thủ thuật",
          ko: "시술 중",
          ar: "أثناء الإجراء",
        },
        paragraphs: [
          {
            en: "Sedation is given through a small IV, and most patients sleep comfortably and feel little or nothing. While you rest on your side, the doctor guides the colonoscope through the colon and examines the lining carefully.",
            es: "La sedación se administra por una vía intravenosa, y la mayoría de los pacientes duerme cómodamente y siente poco o nada. Mientras usted descansa de lado, el médico guía el colonoscopio a través del colon y examina el revestimiento con cuidado.",
            vi: "Thuốc an thần được truyền qua một đường tĩnh mạch nhỏ, và hầu hết bệnh nhân ngủ thoải mái, hầu như không cảm thấy gì. Trong khi quý vị nằm nghiêng nghỉ ngơi, bác sĩ đưa ống soi qua đại tràng và kiểm tra kỹ lớp niêm mạc.",
            ko: "가는 정맥주사로 진정제를 투여하며, 대부분의 환자분은 편안하게 잠들어 거의 아무것도 느끼지 못합니다. 옆으로 누워 쉬는 동안 의사가 대장내시경을 대장을 따라 진입시키며 점막을 주의 깊게 살펴봅니다.",
            ar: "يُعطى المهدئ عبر وريد صغير، وينام معظم المرضى بارتياح ولا يشعرون إلا بالقليل أو لا شيء. وبينما تستلقي على جانبك، يوجه الطبيب منظار القولون عبر القولون ويفحص بطانته بعناية.",
          },
          {
            en: "Removing polyps and taking biopsies are painless. The exam itself typically takes well under an hour.",
            es: "Extirpar pólipos y tomar biopsias no duele. El examen en sí normalmente dura bastante menos de una hora.",
            vi: "Cắt polyp và lấy sinh thiết không gây đau. Bản thân cuộc kiểm tra thường kéo dài chưa đến một giờ, thậm chí ngắn hơn nhiều.",
            ko: "용종 제거와 생검은 통증이 없습니다. 검사 자체는 보통 한 시간이 훨씬 안 걸립니다.",
            ar: "استئصال السلائل وأخذ الخزعات لا يسببان ألمًا. ويستغرق الفحص نفسه عادة أقل من ساعة بكثير.",
          },
        ],
      },
      {
        heading: {
          en: "Afterward and your results",
          es: "Después del examen y sus resultados",
          vi: "Sau cuộc kiểm tra và kết quả của quý vị",
          ko: "검사 후와 검사 결과",
          ar: "بعد الفحص ونتائجك",
        },
        paragraphs: [
          {
            en: "You will wake in a recovery area and may feel gassy or bloated for a short while as the air used during the exam passes. Most people eat normally later the same day and return to their usual activities the next morning.",
            es: "Despertará en un área de recuperación y puede sentir gases o inflamación por un rato, mientras sale el aire utilizado durante el examen. La mayoría de las personas come normalmente ese mismo día y retoma sus actividades habituales a la mañana siguiente.",
            vi: "Quý vị sẽ tỉnh dậy ở khu hồi tỉnh và có thể thấy sình hơi hoặc đầy bụng trong chốc lát, khi lượng khí bơm vào trong lúc kiểm tra thoát ra ngoài. Hầu hết mọi người ăn uống bình thường ngay trong ngày và trở lại sinh hoạt thường lệ vào sáng hôm sau.",
            ko: "회복 구역에서 깨어나며, 검사 중에 넣은 공기가 배출되는 동안 잠시 가스가 차거나 더부룩할 수 있습니다. 대부분 같은 날 늦게 정상적으로 식사하고 다음 날 아침이면 평소 활동으로 돌아갑니다.",
            ar: "ستستيقظ في منطقة الإفاقة وقد تشعر بغازات أو انتفاخ لفترة قصيرة ريثما يخرج الهواء المستخدم أثناء الفحص. يأكل معظم الأشخاص بشكل طبيعي في وقت لاحق من اليوم نفسه ويعودون إلى أنشطتهم المعتادة في صباح اليوم التالي.",
          },
          {
            en: "Your doctor will usually explain what was found before you go home; biopsy results follow within days. How soon you need another colonoscopy depends on what was found, and your care team will give you a clear timeline.",
            es: "Por lo general, su médico le explicará lo que se encontró antes de que regrese a casa; los resultados de las biopsias llegan en unos días. Cuándo necesitará otra colonoscopia depende de los hallazgos, y su equipo de atención le dará un calendario claro.",
            vi: "Bác sĩ thường sẽ giải thích những gì tìm thấy trước khi quý vị về nhà; kết quả sinh thiết có sau vài ngày. Bao lâu nữa quý vị cần nội soi đại tràng lần tiếp theo tùy thuộc vào những gì được tìm thấy, và đội ngũ chăm sóc sẽ đưa cho quý vị một lịch trình rõ ràng.",
            ko: "대개 귀가 전에 의사가 발견된 내용을 설명해 드리며, 생검 결과는 며칠 안에 나옵니다. 다음 대장내시경 검사를 언제 받아야 하는지는 이번 검사에서 발견된 내용에 따라 달라지며, 진료팀이 명확한 일정을 알려 드립니다.",
            ar: "عادة ما يشرح لك طبيبك ما وُجد قبل عودتك إلى المنزل؛ وتصدر نتائج الخزعات في غضون أيام. ويتوقف موعد حاجتك إلى تنظير قولون آخر على ما وُجد، وسيعطيك فريق الرعاية جدولًا زمنيًا واضحًا.",
          },
        ],
      },
    ],
  },
  {
    slug: "capsule-endoscopy",
    legacyId: "48156",
    group: "procedures",
    title: {
      en: "Understanding Capsule Endoscopy",
      es: "Entienda la endoscopia por cápsula",
      vi: "Tìm hiểu về nội soi bằng viên nang",
      ko: "캡슐내시경 검사의 이해",
      ar: "فهم التنظير بالكبسولة",
    },
    summary: {
      en: "A pill-sized camera you swallow photographs the small intestine — the part of the digestive tract other scopes cannot easily reach — with no sedation needed.",
      es: "Una cámara del tamaño de una píldora que usted traga fotografía el intestino delgado, la parte del tubo digestivo que otros endoscopios no alcanzan con facilidad, sin necesidad de sedación.",
      vi: "Một camera cỡ viên thuốc mà quý vị nuốt vào sẽ chụp ảnh ruột non — phần của đường tiêu hóa mà các ống nội soi khác khó tiếp cận — và không cần dùng thuốc an thần.",
      ko: "삼키는 알약 크기의 카메라가 다른 내시경으로는 접근하기 어려운 소화관 부위인 소장을 촬영하며, 진정제가 필요 없습니다.",
      ar: "كاميرا بحجم حبة الدواء تبتلعها فتلتقط صورًا للأمعاء الدقيقة — الجزء من الجهاز الهضمي الذي يصعب على المناظير الأخرى الوصول إليه — دون الحاجة إلى تهدئة.",
    },
    sections: [
      {
        paragraphs: [
          {
            en: "Capsule endoscopy uses a camera the size of a large vitamin pill. You swallow it with water, and as it travels naturally through your digestive system it takes thousands of pictures of the small intestine, the long middle section of the gut that standard endoscopes cannot easily reach.",
            es: "La endoscopia por cápsula utiliza una cámara del tamaño de una vitamina grande. Usted la traga con agua y, mientras recorre de forma natural su sistema digestivo, toma miles de fotografías del intestino delgado, la larga sección media del tubo digestivo que los endoscopios convencionales no alcanzan con facilidad.",
            vi: "Nội soi bằng viên nang sử dụng một camera có kích thước bằng viên vitamin lớn. Quý vị nuốt nó với nước, và trong khi di chuyển tự nhiên qua hệ tiêu hóa, nó chụp hàng nghìn bức ảnh của ruột non, đoạn giữa dài của ống tiêu hóa mà các ống nội soi tiêu chuẩn khó tiếp cận.",
            ko: "캡슐내시경 검사는 큰 비타민 알약 크기의 카메라를 사용합니다. 물과 함께 삼키면 캡슐이 소화기관을 자연스럽게 지나가면서, 일반 내시경으로는 접근하기 어려운 소화관의 긴 중간 부분인 소장의 사진을 수천 장 촬영합니다.",
            ar: "يستخدم التنظير بالكبسولة كاميرا بحجم حبة فيتامين كبيرة. تبتلعها مع الماء، وبينما تنتقل بشكل طبيعي عبر جهازك الهضمي تلتقط آلاف الصور للأمعاء الدقيقة، وهي القسم الأوسط الطويل من القناة الهضمية الذي يصعب على المناظير العادية الوصول إليه.",
          },
          {
            en: "The images are transmitted to a small recorder you wear during the day. The capsule itself is disposable: it leaves your body in a bowel movement, usually within a day or two, and is not retrieved.",
            es: "Las imágenes se transmiten a una pequeña grabadora que usted lleva puesta durante el día. La cápsula es desechable: sale del cuerpo en una evacuación, por lo general en uno o dos días, y no se recupera.",
            vi: "Hình ảnh được truyền đến một máy ghi nhỏ mà quý vị đeo trong ngày. Bản thân viên nang dùng một lần: nó rời khỏi cơ thể theo phân, thường trong vòng một hoặc hai ngày, và không cần thu hồi lại.",
            ko: "영상은 낮 동안 몸에 착용하는 작은 기록 장치로 전송됩니다. 캡슐 자체는 일회용으로, 보통 하루나 이틀 안에 대변과 함께 몸 밖으로 나오며 회수하지 않습니다.",
            ar: "تُرسل الصور إلى مسجل صغير ترتديه خلال اليوم. أما الكبسولة نفسها فتُستعمل مرة واحدة: تخرج من جسمك مع البراز، عادة خلال يوم أو يومين، ولا يتم استرجاعها.",
          },
        ],
      },
      {
        heading: {
          en: "Why it is recommended",
          es: "Por qué se recomienda",
          vi: "Vì sao được đề nghị thực hiện",
          ko: "권장되는 이유",
          ar: "لماذا يوصى به",
        },
        paragraphs: [
          {
            en: "Your gastroenterologist may recommend capsule endoscopy when the source of a problem seems to lie in the small intestine — for example, unexplained bleeding or iron-deficiency anemia after a normal upper endoscopy and colonoscopy, suspected Crohn's disease of the small bowel, or the need to check for small-intestine polyps or tumors.",
            es: "Su gastroenterólogo puede recomendar la endoscopia por cápsula cuando el origen de un problema parece estar en el intestino delgado; por ejemplo, sangrado o anemia por deficiencia de hierro sin explicación después de una endoscopia superior y una colonoscopia normales, sospecha de enfermedad de Crohn del intestino delgado, o la necesidad de buscar pólipos o tumores en esa zona.",
            vi: "Bác sĩ chuyên khoa tiêu hóa có thể đề nghị nội soi bằng viên nang khi nguồn gốc của vấn đề dường như nằm ở ruột non — ví dụ, chảy máu hoặc thiếu máu do thiếu sắt không rõ nguyên nhân sau khi nội soi tiêu hóa trên và nội soi đại tràng cho kết quả bình thường, nghi ngờ bệnh Crohn ở ruột non, hoặc cần kiểm tra polyp hay khối u ở ruột non.",
            ko: "문제의 원인이 소장에 있는 것으로 보일 때 소화기내과 전문의가 캡슐내시경 검사를 권할 수 있습니다. 예를 들어 상부내시경과 대장내시경 검사가 정상인데도 원인을 알 수 없는 출혈이나 철결핍성 빈혈이 있는 경우, 소장의 크론병이 의심되는 경우, 소장의 용종이나 종양을 확인해야 하는 경우가 이에 해당합니다.",
            ar: "قد يوصي طبيب الجهاز الهضمي بالتنظير بالكبسولة عندما يبدو أن مصدر المشكلة يقع في الأمعاء الدقيقة — على سبيل المثال، نزيف غير مبرر أو فقر دم بعوز الحديد بعد تنظير علوي وتنظير قولون طبيعيين، أو اشتباه بداء كرون في الأمعاء الدقيقة، أو الحاجة إلى البحث عن سلائل أو أورام في الأمعاء الدقيقة.",
          },
        ],
      },
      {
        heading: {
          en: "How to prepare",
          es: "Cómo prepararse",
          vi: "Cách chuẩn bị",
          ko: "준비 방법",
          ar: "كيف تستعد",
        },
        paragraphs: [
          {
            en: "You will typically stop eating the evening before the test, and your doctor may prescribe a light prep so the images are clear. Ask which of your medicines you should take that morning.",
            es: "Normalmente dejará de comer la noche anterior a la prueba, y su médico puede recetar una preparación ligera para que las imágenes salgan claras. Pregunte cuáles de sus medicamentos debe tomar esa mañana.",
            vi: "Thông thường, quý vị sẽ ngừng ăn từ tối hôm trước ngày làm xét nghiệm, và bác sĩ có thể kê một loại thuốc chuẩn bị nhẹ để hình ảnh được rõ. Hãy hỏi xem sáng hôm đó quý vị nên uống những thuốc nào.",
            ko: "보통 검사 전날 저녁부터 금식하며, 선명한 영상을 위해 의사가 가벼운 장 정결제를 처방할 수 있습니다. 검사 당일 아침에 어떤 약을 복용해야 하는지 문의하십시오.",
            ar: "ستتوقف عادة عن الأكل مساء اليوم السابق للفحص، وقد يصف لك طبيبك تحضيرًا خفيفًا لتكون الصور واضحة. اسأل عن الأدوية التي ينبغي تناولها في ذلك الصباح.",
          },
          {
            en: "Tell your care team if you have trouble swallowing, previous abdominal surgery, a known narrowing of the bowel, or an implanted heart device such as a pacemaker; these are all things your doctor weighs beforehand.",
            es: "Informe a su equipo de atención si tiene dificultad para tragar, cirugías abdominales previas, un estrechamiento conocido del intestino o un dispositivo cardíaco implantado, como un marcapasos; todo esto lo evalúa su médico de antemano.",
            vi: "Hãy cho đội ngũ chăm sóc biết nếu quý vị khó nuốt, từng phẫu thuật ổ bụng, có đoạn ruột bị hẹp đã biết, hoặc có thiết bị tim cấy ghép như máy tạo nhịp; đây đều là những điều bác sĩ cân nhắc trước.",
            ko: "삼키기가 어렵거나, 복부 수술을 받은 적이 있거나, 장이 좁아져 있다고 알고 있거나, 심박조율기 같은 심장 삽입 기기가 있는 경우 진료팀에 알려 주십시오. 이 모든 사항은 의사가 사전에 검토합니다.",
            ar: "أخبر فريق الرعاية إذا كنت تعاني صعوبة في البلع، أو خضعت لجراحة سابقة في البطن، أو لديك تضيق معروف في الأمعاء، أو جهاز قلبي مزروع مثل منظم ضربات القلب؛ فكل هذه أمور يقيمها طبيبك مسبقًا.",
          },
        ],
      },
      {
        heading: {
          en: "On the day of the test",
          es: "El día de la prueba",
          vi: "Vào ngày làm xét nghiệm",
          ko: "검사 당일",
          ar: "في يوم الفحص",
        },
        paragraphs: [
          {
            en: "At the office you will swallow the capsule with a sip of water and be fitted with the small recorder, worn on a belt or over the shoulder. You can then leave and go about a quiet, normal day.",
            es: "En el consultorio tragará la cápsula con un sorbo de agua y se le colocará la pequeña grabadora, que se lleva en un cinturón o colgada al hombro. Después podrá salir y pasar un día tranquilo y normal.",
            vi: "Tại phòng khám, quý vị sẽ nuốt viên nang với một ngụm nước và được gắn máy ghi nhỏ, đeo ở thắt lưng hoặc quàng qua vai. Sau đó quý vị có thể ra về và trải qua một ngày yên tĩnh, bình thường.",
            ko: "진료실에서 물 한 모금과 함께 캡슐을 삼키고, 벨트나 어깨에 착용하는 작은 기록 장치를 부착받습니다. 그 후에는 자리를 떠나 조용하고 평범한 하루를 보내시면 됩니다.",
            ar: "في العيادة ستبتلع الكبسولة مع رشفة ماء وسيُثبت لك المسجل الصغير، الذي يُرتدى على حزام أو فوق الكتف. بعدها يمكنك المغادرة وقضاء يوم هادئ وطبيعي.",
          },
          {
            en: "Your instructions will say when you may drink clear liquids and eat a light snack, usually a few hours in. Avoid strenuous exercise, and do not schedule an MRI until you are sure the capsule has passed.",
            es: "Sus instrucciones indicarán cuándo puede beber líquidos claros y comer algo ligero, por lo general unas horas después. Evite el ejercicio intenso y no programe una resonancia magnética hasta estar seguro de que la cápsula salió del cuerpo.",
            vi: "Hướng dẫn của quý vị sẽ cho biết khi nào có thể uống chất lỏng trong và ăn nhẹ, thường là vài giờ sau đó. Tránh vận động gắng sức, và không xếp lịch chụp cộng hưởng từ (MRI) cho đến khi chắc chắn viên nang đã ra khỏi cơ thể.",
            ko: "맑은 액체를 마시고 가벼운 간식을 먹을 수 있는 시점은 안내문에 나와 있으며, 보통 몇 시간 후입니다. 격렬한 운동은 피하시고, 캡슐이 몸 밖으로 나온 것이 확실해질 때까지 MRI 검사를 예약하지 마십시오.",
            ar: "ستحدد تعليماتك متى يمكنك شرب السوائل الصافية وتناول وجبة خفيفة، عادة بعد بضع ساعات. تجنب التمارين الشاقة، ولا تحدد موعدًا لتصوير بالرنين المغناطيسي حتى تتأكد من خروج الكبسولة من جسمك.",
          },
        ],
      },
      {
        heading: {
          en: "Afterward and results",
          es: "Después de la prueba y resultados",
          vi: "Sau xét nghiệm và kết quả",
          ko: "검사 후와 결과",
          ar: "بعد الفحص والنتائج",
        },
        paragraphs: [
          {
            en: "You will return the recorder at the end of the day, usually after about eight hours. There is no sedation and no recovery time, so most people work or run errands as usual while wearing it.",
            es: "Devolverá la grabadora al final del día, por lo general después de unas ocho horas. No hay sedación ni tiempo de recuperación, así que la mayoría de las personas trabaja o hace sus pendientes con normalidad mientras la lleva puesta.",
            vi: "Quý vị sẽ trả lại máy ghi vào cuối ngày, thường là sau khoảng tám giờ. Không có thuốc an thần và không cần thời gian hồi phục, nên hầu hết mọi người vẫn làm việc hoặc lo công việc thường ngày trong khi đeo máy.",
            ko: "기록 장치는 하루가 끝날 때, 보통 약 8시간 후에 반납합니다. 진정제도 회복 시간도 필요 없으므로, 대부분 착용한 채로 평소처럼 일하거나 볼일을 봅니다.",
            ar: "ستعيد المسجل في نهاية اليوم، عادة بعد نحو ثماني ساعات. لا توجد تهدئة ولا وقت للتعافي، لذا يعمل معظم الأشخاص أو يقضون مشاويرهم كالمعتاد أثناء ارتدائه.",
          },
          {
            en: "Reviewing many thousands of images takes time, so expect results in the days that follow rather than the same day. If you have not seen the capsule pass, or you develop abdominal pain, bloating, or vomiting, contact your care team; rarely, an X-ray is used to confirm the capsule has left the body.",
            es: "Revisar muchos miles de imágenes toma tiempo, así que espere los resultados en los días siguientes y no el mismo día. Si no ha visto salir la cápsula, o presenta dolor abdominal, inflamación o vómitos, comuníquese con su equipo de atención; en casos poco comunes se usa una radiografía para confirmar que la cápsula salió del cuerpo.",
            vi: "Việc xem xét nhiều nghìn bức ảnh cần thời gian, nên kết quả sẽ có trong những ngày sau đó chứ không phải ngay trong ngày. Nếu quý vị chưa thấy viên nang được thải ra, hoặc xuất hiện đau bụng, chướng bụng hay nôn, hãy liên hệ với đội ngũ chăm sóc; hiếm khi cần chụp X-quang để xác nhận viên nang đã ra khỏi cơ thể.",
            ko: "수천 장의 영상을 판독하는 데는 시간이 걸리므로, 결과는 당일이 아니라 며칠 뒤에 나온다고 생각하시면 됩니다. 캡슐이 배출되는 것을 보지 못했거나 복통, 복부 팽만, 구토가 생기면 진료팀에 연락하십시오. 드물게 캡슐이 몸 밖으로 나갔는지 확인하기 위해 X선 촬영을 하기도 합니다.",
            ar: "تستغرق مراجعة آلاف الصور وقتًا، لذا توقع النتائج في الأيام التالية لا في اليوم نفسه. وإذا لم ترَ الكبسولة تخرج، أو أُصبت بألم في البطن أو انتفاخ أو قيء، فاتصل بفريق الرعاية؛ وفي حالات نادرة تُستخدم صورة أشعة سينية للتأكد من خروج الكبسولة من الجسم.",
          },
        ],
      },
    ],
  },
  {
    slug: "peg-feeding-tube",
    legacyId: "48157",
    group: "procedures",
    title: {
      en: "Understanding Percutaneous Endoscopic Gastrostomy (PEG)",
      es: "Entienda la gastrostomía endoscópica percutánea (PEG)",
      vi: "Tìm hiểu về mở dạ dày ra da qua nội soi (PEG)",
      ko: "경피적 내시경 위루술(PEG)의 이해",
      ar: "فهم فغر المعدة بالمنظار عبر الجلد (PEG)",
    },
    summary: {
      en: "A PEG places a soft feeding tube through the skin into the stomach, so patients who cannot swallow safely can still receive nutrition, fluids, and medicines.",
      es: "La PEG coloca una sonda de alimentación suave a través de la piel hasta el estómago, para que los pacientes que no pueden tragar con seguridad reciban nutrición, líquidos y medicamentos.",
      vi: "PEG đặt một ống nuôi ăn mềm xuyên qua da vào dạ dày, để những bệnh nhân không thể nuốt an toàn vẫn nhận được dinh dưỡng, nước và thuốc.",
      ko: "PEG는 피부를 통해 위로 부드러운 영양공급관을 삽입하는 시술로, 안전하게 삼킬 수 없는 환자도 영양, 수분, 약물을 공급받을 수 있게 합니다.",
      ar: "يضع إجراء PEG أنبوب تغذية لينًا عبر الجلد إلى داخل المعدة، حتى يتمكن المرضى الذين لا يستطيعون البلع بأمان من تلقي التغذية والسوائل والأدوية.",
    },
    sections: [
      {
        paragraphs: [
          {
            en: "A percutaneous endoscopic gastrostomy, or PEG, is a procedure that places a soft feeding tube through the skin of the abdomen directly into the stomach. The tube allows nutrition, fluids, and medicines to be given without swallowing.",
            es: "La gastrostomía endoscópica percutánea, o PEG por sus siglas en inglés, es un procedimiento que coloca una sonda de alimentación suave a través de la piel del abdomen, directamente hasta el estómago. La sonda permite dar nutrición, líquidos y medicamentos sin necesidad de tragar.",
            vi: "Mở dạ dày ra da qua nội soi, gọi tắt là PEG, là thủ thuật đặt một ống nuôi ăn mềm xuyên qua da bụng vào thẳng dạ dày. Ống này cho phép đưa dinh dưỡng, nước và thuốc vào cơ thể mà không cần nuốt.",
            ko: "경피적 내시경 위루술(PEG)은 복부 피부를 통해 위 속으로 직접 부드러운 영양공급관을 삽입하는 시술입니다. 이 관을 통해 삼키지 않고도 영양, 수분, 약물을 공급할 수 있습니다.",
            ar: "فغر المعدة بالمنظار عبر الجلد، أو PEG، هو إجراء يضع أنبوب تغذية لينًا عبر جلد البطن مباشرة إلى داخل المعدة. ويتيح الأنبوب إعطاء التغذية والسوائل والأدوية دون بلع.",
          },
          {
            en: "A PEG can be temporary or long-term, depending on the condition being treated. Your gastroenterologist will discuss the goals of the tube, and the alternatives, with you and your family before anything is scheduled.",
            es: "Una PEG puede ser temporal o de largo plazo, según la condición que se esté tratando. Su gastroenterólogo conversará sobre los objetivos de la sonda, y las alternativas, con usted y su familia antes de programar nada.",
            vi: "PEG có thể là tạm thời hoặc lâu dài, tùy theo bệnh đang được điều trị. Bác sĩ chuyên khoa tiêu hóa sẽ trao đổi về mục tiêu của ống nuôi ăn, và các lựa chọn thay thế, với quý vị và gia đình trước khi lên lịch bất cứ điều gì.",
            ko: "PEG는 치료 중인 질환에 따라 일시적일 수도 있고 장기적일 수도 있습니다. 소화기내과 전문의가 일정을 잡기 전에 관의 목적과 대안에 대해 환자분 및 가족과 상의합니다.",
            ar: "قد يكون أنبوب PEG مؤقتًا أو طويل الأمد، حسب الحالة التي تُعالج. وسيناقش طبيب الجهاز الهضمي أهداف الأنبوب وبدائله معك ومع عائلتك قبل تحديد أي موعد.",
          },
        ],
      },
      {
        heading: {
          en: "Why it may be recommended",
          es: "Por qué puede recomendarse",
          vi: "Vì sao có thể được đề nghị thực hiện",
          ko: "권장될 수 있는 이유",
          ar: "لماذا قد يوصى به",
        },
        paragraphs: [
          {
            en: "A PEG is considered when someone cannot swallow safely, or cannot take in enough food by mouth for a prolonged period, but the stomach and intestines still work. Common examples include swallowing problems after a stroke or with certain neurologic conditions, and treatments of the head and neck that make eating difficult. The aim is simple: dependable nutrition while protecting the lungs from food going down the wrong way.",
            es: "Una PEG se considera cuando una persona no puede tragar con seguridad, o no logra alimentarse lo suficiente por la boca durante un periodo prolongado, pero el estómago y los intestinos siguen funcionando. Ejemplos comunes incluyen problemas para tragar después de un derrame cerebral o con ciertas condiciones neurológicas, y tratamientos de cabeza y cuello que dificultan comer. El objetivo es simple: una nutrición confiable mientras se protege a los pulmones de que la comida se vaya por el camino equivocado.",
            vi: "PEG được cân nhắc khi một người không thể nuốt an toàn, hoặc không thể ăn đủ qua đường miệng trong thời gian dài, nhưng dạ dày và ruột vẫn hoạt động. Các ví dụ thường gặp gồm khó nuốt sau đột quỵ hoặc do một số bệnh thần kinh, và các đợt điều trị vùng đầu cổ khiến việc ăn uống khó khăn. Mục tiêu rất đơn giản: bảo đảm nguồn dinh dưỡng đáng tin cậy đồng thời bảo vệ phổi khỏi việc thức ăn đi nhầm đường.",
            ko: "PEG는 안전하게 삼킬 수 없거나 오랜 기간 입으로 충분히 먹을 수 없지만 위와 장은 정상적으로 기능하는 경우에 고려됩니다. 흔한 예로는 뇌졸중 후나 특정 신경계 질환으로 인한 삼킴 장애, 먹는 것을 어렵게 만드는 두경부 치료가 있습니다. 목표는 단순합니다. 음식물이 잘못된 길로 넘어가지 않도록 폐를 보호하면서 믿을 수 있는 영양 공급을 유지하는 것입니다.",
            ar: "يُدرس خيار PEG عندما يتعذر على الشخص البلع بأمان، أو لا يستطيع تناول ما يكفي من الطعام عن طريق الفم لفترة طويلة، بينما تعمل المعدة والأمعاء بشكل سليم. ومن الأمثلة الشائعة مشكلات البلع بعد السكتة الدماغية أو مع بعض الحالات العصبية، وعلاجات الرأس والرقبة التي تجعل الأكل صعبًا. والهدف بسيط: تغذية يُعتمد عليها مع حماية الرئتين من دخول الطعام في المسار الخطأ.",
          },
        ],
      },
      {
        heading: {
          en: "How to prepare",
          es: "Cómo prepararse",
          vi: "Cách chuẩn bị",
          ko: "준비 방법",
          ar: "كيف تستعد",
        },
        paragraphs: [
          {
            en: "You will fast for several hours beforehand. Your care team will review your medicines, blood thinners in particular, and usually gives a dose of antibiotics before the procedure to lower the chance of infection. Because sedation is used, plan for someone to accompany you and take you home.",
            es: "Ayunará durante varias horas antes. Su equipo de atención revisará sus medicamentos, en particular los anticoagulantes, y por lo general administra una dosis de antibióticos antes del procedimiento para reducir la probabilidad de infección. Como se usa sedación, planee que alguien le acompañe y le lleve a casa.",
            vi: "Quý vị sẽ nhịn ăn trong vài giờ trước đó. Đội ngũ chăm sóc sẽ rà soát các thuốc của quý vị, đặc biệt là thuốc chống đông máu, và thường cho một liều kháng sinh trước thủ thuật để giảm nguy cơ nhiễm trùng. Vì có dùng thuốc an thần, hãy sắp xếp để có người đi cùng và đưa quý vị về nhà.",
            ko: "시술 전 몇 시간 동안 금식합니다. 진료팀이 복용 중인 약, 특히 항응고제를 확인하고, 감염 가능성을 낮추기 위해 보통 시술 전에 항생제를 한 차례 투여합니다. 진정제를 사용하므로 동행하여 집까지 데려다줄 사람을 준비하십시오.",
            ar: "ستصوم عدة ساعات قبل الإجراء. سيراجع فريق الرعاية أدويتك، وخاصة مميعات الدم، ويعطي عادة جرعة من المضادات الحيوية قبل الإجراء لتقليل احتمال العدوى. ولأن التهدئة تُستخدم، رتب أن يرافقك شخص ويأخذك إلى المنزل.",
          },
        ],
      },
      {
        heading: {
          en: "How the tube is placed",
          es: "Cómo se coloca la sonda",
          vi: "Cách đặt ống",
          ko: "관을 넣는 방법",
          ar: "كيفية وضع الأنبوب",
        },
        paragraphs: [
          {
            en: "With you sedated and comfortable, the doctor passes an endoscope through the mouth into the stomach and uses its light to choose a safe spot on the skin. That small area is numbed, a small opening is made, and the tube is guided into position.",
            es: "Con usted sedado y cómodo, el médico pasa un endoscopio por la boca hasta el estómago y usa su luz para elegir un punto seguro en la piel. Esa pequeña zona se adormece con anestesia local, se hace una abertura pequeña y la sonda se guía hasta su posición.",
            vi: "Khi quý vị đã được an thần và nằm thoải mái, bác sĩ đưa ống nội soi qua miệng xuống dạ dày và dùng ánh đèn của nó để chọn một vị trí an toàn trên da. Vùng da nhỏ đó được gây tê, một lỗ nhỏ được mở ra, và ống được dẫn vào đúng vị trí.",
            ko: "진정 상태에서 편안하게 누워 있는 동안, 의사가 내시경을 입을 통해 위까지 넣고 그 불빛을 이용해 피부에서 안전한 지점을 고릅니다. 그 작은 부위를 국소 마취하고 작은 구멍을 낸 뒤 관을 제자리로 넣습니다.",
            ar: "بينما تكون تحت التهدئة ومرتاحًا، يمرر الطبيب المنظار عبر الفم إلى المعدة ويستخدم ضوءه لاختيار موضع آمن على الجلد. تُخدر تلك المنطقة الصغيرة، وتُفتح فتحة صغيرة، ويُوجه الأنبوب إلى موضعه.",
          },
          {
            en: "A soft internal bumper and an external disc hold it gently in place. The placement itself usually takes less than an hour.",
            es: "Un tope interno suave y un disco externo la sostienen con suavidad en su lugar. La colocación en sí suele tomar menos de una hora.",
            vi: "Một nút chặn mềm bên trong và một đĩa cố định bên ngoài giữ ống nhẹ nhàng đúng chỗ. Việc đặt ống thường mất chưa đến một giờ.",
            ko: "부드러운 내부 고정판과 외부 원판이 관을 부드럽게 제자리에 고정합니다. 관을 넣는 과정 자체는 대개 한 시간이 걸리지 않습니다.",
            ar: "يثبته في مكانه بلطف مصد داخلي لين وقرص خارجي. ويستغرق الوضع نفسه عادة أقل من ساعة.",
          },
        ],
      },
      {
        heading: {
          en: "Caring for a PEG tube",
          es: "El cuidado de la sonda PEG",
          vi: "Chăm sóc ống PEG",
          ko: "PEG 관 관리",
          ar: "العناية بأنبوب PEG",
        },
        paragraphs: [
          {
            en: "Mild soreness at the site is normal for a few days and is managed with simple measures. Before you go home, your care team will show you, and anyone helping you, how to keep the skin clean, flush the tube, and give feedings and medicines through it.",
            es: "Una molestia leve en el sitio es normal durante unos días y se maneja con medidas sencillas. Antes de irse a casa, su equipo de atención le mostrará, a usted y a quien le ayude, cómo mantener la piel limpia, cómo enjuagar la sonda y cómo dar las alimentaciones y los medicamentos a través de ella.",
            vi: "Đau nhẹ tại vị trí đặt ống là bình thường trong vài ngày và được xử trí bằng các biện pháp đơn giản. Trước khi quý vị về nhà, đội ngũ chăm sóc sẽ hướng dẫn quý vị, và người hỗ trợ quý vị, cách giữ da sạch, cách bơm rửa ống, và cách cho ăn và cho thuốc qua ống.",
            ko: "삽입 부위가 며칠간 약간 아픈 것은 정상이며 간단한 방법으로 관리됩니다. 귀가 전에 진료팀이 환자분과 돌봐 주실 분에게 피부를 청결하게 유지하는 법, 관을 세척하는 법, 관을 통해 영양과 약을 주는 법을 알려 드립니다.",
            ar: "من الطبيعي الشعور بألم خفيف في الموضع لبضعة أيام، ويُعالج بإجراءات بسيطة. وقبل عودتك إلى المنزل، سيريك فريق الرعاية، وكل من يساعدك، كيفية إبقاء الجلد نظيفًا، وشطف الأنبوب، وإعطاء الوجبات والأدوية من خلاله.",
          },
          {
            en: "Once healed, the site needs only routine care, and most daily activities can continue. Contact your care team promptly if you notice spreading redness, drainage, fever, or worsening pain at the site, or if the tube comes out. When the tube is no longer needed, your doctor can remove or replace it.",
            es: "Una vez cicatrizado, el sitio solo necesita cuidados de rutina, y la mayoría de las actividades diarias puede continuar. Comuníquese pronto con su equipo de atención si nota enrojecimiento que se extiende, secreción, fiebre o dolor que empeora en el sitio, o si la sonda se sale. Cuando la sonda ya no sea necesaria, su médico puede retirarla o reemplazarla.",
            vi: "Khi đã lành, vị trí đặt ống chỉ cần chăm sóc thường quy, và hầu hết các hoạt động hằng ngày có thể tiếp tục. Hãy liên hệ ngay với đội ngũ chăm sóc nếu quý vị thấy vùng đỏ lan rộng, chảy dịch, sốt hoặc đau ngày càng nặng tại vị trí đặt ống, hoặc nếu ống bị tuột ra. Khi không còn cần ống nữa, bác sĩ có thể rút hoặc thay ống.",
            ko: "상처가 아물고 나면 삽입 부위는 일상적인 관리만 필요하며, 대부분의 일상 활동을 계속할 수 있습니다. 삽입 부위의 붉어짐이 퍼지거나, 분비물, 발열, 통증 악화가 있거나 관이 빠지면 즉시 진료팀에 연락하십시오. 관이 더 이상 필요 없게 되면 의사가 제거하거나 교체할 수 있습니다.",
            ar: "بعد الالتئام لا يحتاج الموضع إلا إلى عناية روتينية، ويمكن مواصلة معظم الأنشطة اليومية. اتصل بفريق الرعاية فورًا إذا لاحظت احمرارًا يتسع، أو إفرازات، أو حمى، أو ألمًا يزداد سوءًا في الموضع، أو إذا خرج الأنبوب. وعندما لا يعود الأنبوب ضروريًا، يمكن لطبيبك إزالته أو استبداله.",
          },
        ],
      },
    ],
  },
  {
    slug: "esophageal-manometry-ph-impedance",
    legacyId: "48160",
    group: "procedures",
    title: {
      en: "Understanding Esophageal Manometry & 24-Hour pH and Impedance Tests",
      es: "Entienda la manometría esofágica y las pruebas de pH e impedancia de 24 horas",
      vi: "Tìm hiểu về đo áp lực thực quản và các xét nghiệm pH – trở kháng 24 giờ",
      ko: "식도내압검사와 24시간 pH·임피던스 검사의 이해",
      ar: "فهم قياس ضغط المريء واختبارات درجة الحموضة والمعاوقة على مدار 24 ساعة",
    },
    summary: {
      en: "Two companion tests: manometry measures how well the esophagus moves, and the 24-hour pH and impedance study measures reflux during an ordinary day.",
      es: "Dos pruebas complementarias: la manometría mide qué tan bien se mueve el esófago, y el estudio de pH e impedancia de 24 horas mide el reflujo durante un día normal.",
      vi: "Hai xét nghiệm song hành: đo áp lực thực quản đánh giá thực quản co bóp tốt đến mức nào, còn xét nghiệm pH và trở kháng 24 giờ đo mức độ trào ngược trong một ngày sinh hoạt bình thường.",
      ko: "서로 보완하는 두 가지 검사입니다. 식도내압검사는 식도가 얼마나 잘 움직이는지 측정하고, 24시간 pH·임피던스 검사는 평범한 하루 동안의 역류를 측정합니다.",
      ar: "اختباران متكاملان: يقيس اختبار قياس الضغط مدى جودة حركة المريء، بينما تقيس دراسة درجة الحموضة والمعاوقة على مدار 24 ساعة الارتجاع خلال يوم عادي.",
    },
    sections: [
      {
        paragraphs: [
          {
            en: "The esophagus is the muscular tube that carries food from your mouth to your stomach. When it stops working smoothly, two related tests help show why. Esophageal manometry measures the strength and coordination of the esophageal muscles and of the valve at the bottom of the esophagus.",
            es: "El esófago es el tubo muscular que lleva la comida de la boca al estómago. Cuando deja de funcionar con normalidad, dos pruebas relacionadas ayudan a mostrar por qué. La manometría esofágica mide la fuerza y la coordinación de los músculos del esófago y de la válvula que está en su parte baja.",
            vi: "Thực quản là ống cơ đưa thức ăn từ miệng xuống dạ dày. Khi nó không còn hoạt động trơn tru, hai xét nghiệm liên quan giúp tìm ra lý do. Đo áp lực thực quản đánh giá sức mạnh và sự phối hợp của các cơ thực quản cũng như của van ở đầu dưới thực quản.",
            ko: "식도는 음식물을 입에서 위까지 운반하는 근육으로 된 관입니다. 식도가 원활하게 움직이지 않을 때, 서로 관련된 두 가지 검사가 그 이유를 밝히는 데 도움이 됩니다. 식도내압검사는 식도 근육과 식도 아래쪽에 있는 판막의 힘과 협응을 측정합니다.",
            ar: "المريء هو الأنبوب العضلي الذي ينقل الطعام من فمك إلى معدتك. وعندما يتوقف عن العمل بسلاسة، يساعد اختباران مترابطان في بيان السبب. يقيس اختبار قياس ضغط المريء قوة عضلات المريء وتناسقها، وكذلك الصمام الموجود في أسفل المريء.",
          },
          {
            en: "A 24-hour pH and impedance study measures how often stomach contents, acidic or not, flow back up into the esophagus over a full, ordinary day. The two tests are often done around the same time, because together they give a complete picture of swallowing and reflux.",
            es: "El estudio de pH e impedancia de 24 horas mide con qué frecuencia el contenido del estómago, ácido o no, sube de regreso al esófago a lo largo de un día completo y normal. Las dos pruebas suelen hacerse por las mismas fechas, porque juntas dan una imagen completa de la deglución y del reflujo.",
            vi: "Xét nghiệm pH và trở kháng 24 giờ đo tần suất các chất trong dạ dày, dù có tính axit hay không, trào ngược lên thực quản trong suốt một ngày trọn vẹn, bình thường. Hai xét nghiệm này thường được thực hiện vào khoảng cùng thời gian, vì khi kết hợp lại chúng cho một bức tranh đầy đủ về hoạt động nuốt và tình trạng trào ngược.",
            ko: "24시간 pH·임피던스 검사는 위 내용물이 산성이든 아니든 평범한 하루 동안 얼마나 자주 식도로 역류하는지 측정합니다. 두 검사를 함께하면 삼킴과 역류에 대한 완전한 그림을 얻을 수 있어 비슷한 시기에 시행되는 경우가 많습니다.",
            ar: "تقيس دراسة درجة الحموضة والمعاوقة على مدار 24 ساعة عدد مرات ارتداد محتويات المعدة، حمضية كانت أم لا، إلى المريء خلال يوم كامل عادي. وكثيرًا ما يُجرى الاختباران في وقت متقارب، لأنهما معًا يقدمان صورة كاملة عن البلع والارتجاع.",
          },
        ],
      },
      {
        heading: {
          en: "Why your gastroenterologist may recommend them",
          es: "Por qué su gastroenterólogo puede recomendarlas",
          vi: "Vì sao bác sĩ chuyên khoa tiêu hóa có thể đề nghị thực hiện các xét nghiệm này",
          ko: "소화기내과 전문의가 이 검사들을 권하는 이유",
          ar: "لماذا قد يوصي بهما طبيب الجهاز الهضمي",
        },
        paragraphs: [
          {
            en: "These tests help evaluate difficulty swallowing, the feeling of food sticking, chest pain once the heart has been ruled out, and heartburn or regurgitation that persists despite treatment. They are also a standard step before certain anti-reflux operations, because the results help confirm that surgery is the right choice.",
            es: "Estas pruebas ayudan a evaluar la dificultad para tragar, la sensación de que la comida se atora, el dolor de pecho una vez descartado el corazón, y la acidez o regurgitación que persiste a pesar del tratamiento. También son un paso habitual antes de ciertas cirugías antirreflujo, porque los resultados ayudan a confirmar que la operación es la opción correcta.",
            vi: "Các xét nghiệm này giúp đánh giá tình trạng khó nuốt, cảm giác thức ăn bị mắc lại, đau ngực sau khi đã loại trừ nguyên nhân từ tim, và chứng ợ nóng hoặc trào ngược vẫn dai dẳng dù đã điều trị. Đây cũng là bước tiêu chuẩn trước một số phẫu thuật chống trào ngược, vì kết quả giúp xác nhận rằng phẫu thuật là lựa chọn đúng.",
            ko: "이 검사들은 삼키기 어려움, 음식물이 걸리는 느낌, 심장 문제가 배제된 후의 가슴 통증, 치료에도 계속되는 속쓰림이나 역류를 평가하는 데 도움이 됩니다. 또한 특정 항역류 수술 전에 거치는 표준 단계이기도 한데, 검사 결과가 수술이 올바른 선택인지 확인하는 데 도움이 되기 때문입니다.",
            ar: "تساعد هذه الاختبارات في تقييم صعوبة البلع، والإحساس بالتصاق الطعام، وألم الصدر بعد استبعاد القلب، وحرقة المعدة أو القلس المستمرين رغم العلاج. وهي أيضًا خطوة معتادة قبل بعض عمليات مكافحة الارتجاع، لأن النتائج تساعد في تأكيد أن الجراحة هي الخيار الصحيح.",
          },
        ],
      },
      {
        heading: {
          en: "How to prepare",
          es: "Cómo prepararse",
          vi: "Cách chuẩn bị",
          ko: "준비 방법",
          ar: "كيف تستعد",
        },
        paragraphs: [
          {
            en: "You will be asked not to eat or drink for several hours before the catheter is placed. Some acid-reducing and motility medicines change the results, so your care team will tell you exactly which ones to pause and when; do not stop anything on your own. Sedation is generally not used, because the tests depend on your normal swallowing.",
            es: "Se le pedirá no comer ni beber durante varias horas antes de colocar el catéter. Algunos medicamentos para el ácido y para la motilidad alteran los resultados, así que su equipo de atención le dirá exactamente cuáles suspender y cuándo; no deje de tomar nada por su cuenta. Generalmente no se usa sedación, porque las pruebas dependen de su deglución normal.",
            vi: "Quý vị sẽ được yêu cầu không ăn uống trong vài giờ trước khi đặt ống thông. Một số thuốc giảm axit và thuốc điều hòa nhu động làm thay đổi kết quả, nên đội ngũ chăm sóc sẽ cho quý vị biết chính xác cần tạm ngưng thuốc nào và khi nào; đừng tự ý ngưng bất kỳ thuốc nào. Thường không dùng thuốc an thần, vì các xét nghiệm phụ thuộc vào hoạt động nuốt bình thường của quý vị.",
            ko: "카테터를 넣기 전 몇 시간 동안 먹거나 마시지 않도록 안내받습니다. 일부 위산 억제제와 위장관 운동 관련 약은 결과를 바꾸므로, 어떤 약을 언제 중단해야 하는지 진료팀이 정확히 알려 드립니다. 임의로 약을 끊지 마십시오. 검사가 정상적인 삼킴에 달려 있으므로 진정제는 일반적으로 사용하지 않습니다.",
            ar: "سيُطلب منك الامتناع عن الأكل والشرب لعدة ساعات قبل وضع القسطرة. تغير بعض أدوية خفض الحموضة وأدوية حركة الجهاز الهضمي النتائج، لذا سيخبرك فريق الرعاية بدقة بالأدوية التي يجب إيقافها مؤقتًا ومتى؛ فلا توقف أي دواء من تلقاء نفسك. ولا تُستخدم التهدئة عادة، لأن الاختبارات تعتمد على بلعك الطبيعي.",
          },
        ],
      },
      {
        heading: {
          en: "During the tests",
          es: "Durante las pruebas",
          vi: "Trong khi làm các xét nghiệm",
          ko: "검사 중",
          ar: "أثناء الاختبارات",
        },
        paragraphs: [
          {
            en: "For manometry, a thin, soft catheter is passed through a numbed nostril down into the esophagus. You will sit or lie comfortably and swallow small sips of water on cue while sensors record the pressures. It is common to gag briefly as the tube goes in; that feeling settles quickly, and the study takes roughly half an hour.",
            es: "Para la manometría, se pasa un catéter delgado y suave por una fosa nasal adormecida hasta el esófago. Usted estará sentado o acostado cómodamente y tragará pequeños sorbos de agua cuando se le indique, mientras los sensores registran las presiones. Es común tener arcadas breves cuando entra el catéter; esa sensación pasa rápido, y el estudio dura alrededor de media hora.",
            vi: "Với đo áp lực thực quản, một ống thông mảnh, mềm được luồn qua lỗ mũi đã gây tê xuống thực quản. Quý vị sẽ ngồi hoặc nằm thoải mái và nuốt từng ngụm nước nhỏ theo hiệu lệnh trong khi các cảm biến ghi lại áp lực. Buồn nôn thoáng qua khi ống đi vào là chuyện thường gặp; cảm giác đó dịu đi nhanh, và xét nghiệm kéo dài khoảng nửa giờ.",
            ko: "식도내압검사에서는 마취한 콧구멍을 통해 가늘고 부드러운 카테터를 식도까지 내려보냅니다. 편안하게 앉거나 누운 상태에서 신호에 맞춰 물을 조금씩 삼키는 동안 센서가 압력을 기록합니다. 관이 들어갈 때 잠깐 구역질이 나는 것은 흔한 일이며, 그 느낌은 금방 가라앉고 검사는 대략 30분 정도 걸립니다.",
            ar: "في قياس الضغط، تُمرر قسطرة رفيعة لينة عبر فتحة أنف مخدرة نزولًا إلى المريء. ستجلس أو تستلقي بارتياح وتبتلع رشفات صغيرة من الماء عند الإشارة بينما تسجل المستشعرات الضغوط. من الشائع الشعور بالتهوع لوهلة عند دخول الأنبوب؛ ويهدأ هذا الإحساس سريعًا، وتستغرق الدراسة نحو نصف ساعة.",
          },
          {
            en: "For the 24-hour study, an even thinner catheter stays in place for about a day, taped at the nose and connected to a small recorder you wear. You will go home, eat normally, stay active, and keep a short diary of meals, symptoms, and sleep; living your regular day is exactly what makes the recording useful.",
            es: "Para el estudio de 24 horas, un catéter aún más delgado permanece colocado durante aproximadamente un día, fijado con cinta en la nariz y conectado a una pequeña grabadora que usted lleva consigo. Irá a casa, comerá con normalidad, se mantendrá activo y llevará un breve diario de comidas, síntomas y sueño; vivir su día habitual es justamente lo que hace útil el registro.",
            vi: "Với xét nghiệm 24 giờ, một ống thông còn mảnh hơn được giữ nguyên tại chỗ trong khoảng một ngày, dán cố định ở mũi và nối với một máy ghi nhỏ mà quý vị mang theo. Quý vị sẽ về nhà, ăn uống bình thường, vận động như thường lệ và ghi một cuốn nhật ký ngắn về bữa ăn, triệu chứng và giấc ngủ; sống đúng một ngày bình thường của mình chính là điều làm cho bản ghi trở nên hữu ích.",
            ko: "24시간 검사에서는 이보다 더 가는 카테터를 약 하루 동안 그대로 두는데, 코에 테이프로 고정하고 몸에 착용하는 작은 기록 장치에 연결합니다. 집으로 돌아가 평소대로 식사하고 활동하면서 식사, 증상, 수면에 대한 간단한 일지를 적습니다. 평소와 똑같은 하루를 보내는 것이 바로 이 기록을 유용하게 만드는 요소입니다.",
            ar: "في دراسة الـ 24 ساعة، تبقى قسطرة أرفع في مكانها نحو يوم، مثبتة بشريط عند الأنف وموصولة بمسجل صغير ترتديه. ستعود إلى المنزل وتأكل بشكل طبيعي وتبقى نشيطًا وتدون مذكرات قصيرة عن الوجبات والأعراض والنوم؛ فعيش يومك المعتاد هو بالضبط ما يجعل التسجيل مفيدًا.",
          },
        ],
      },
      {
        heading: {
          en: "Afterward and results",
          es: "Después de las pruebas y resultados",
          vi: "Sau các xét nghiệm và kết quả",
          ko: "검사 후와 결과",
          ar: "بعد الاختبارات والنتائج",
        },
        paragraphs: [
          {
            en: "Removing the catheter takes only a moment, and your nose and throat may feel mildly irritated for a short while.",
            es: "Retirar el catéter toma solo un momento, y la nariz y la garganta pueden sentirse levemente irritadas por un rato.",
            vi: "Việc rút ống thông chỉ mất một khoảnh khắc, và mũi cùng cổ họng của quý vị có thể hơi khó chịu trong một lúc ngắn.",
            ko: "카테터를 빼는 데는 잠깐이면 되고, 코와 목이 잠시 가볍게 따끔거릴 수 있습니다.",
            ar: "لا يستغرق إخراج القسطرة سوى لحظة، وقد تشعر بتهيج خفيف في الأنف والحلق لفترة قصيرة.",
          },
          {
            en: "A specialist then analyzes the measurements, and your gastroenterologist will review the results with you at a follow-up visit. The findings help decide the next step: adjusting medicines, further testing, or a conversation about surgery.",
            es: "Después, un especialista analiza las mediciones, y su gastroenterólogo revisará los resultados con usted en una visita de seguimiento. Los hallazgos ayudan a decidir el siguiente paso: ajustar medicamentos, hacer más pruebas o conversar sobre una cirugía.",
            vi: "Sau đó, một chuyên gia phân tích các số đo, và bác sĩ chuyên khoa tiêu hóa sẽ xem kết quả cùng quý vị trong buổi tái khám. Các phát hiện giúp quyết định bước tiếp theo: điều chỉnh thuốc, làm thêm xét nghiệm, hoặc trao đổi về phẫu thuật.",
            ko: "이후 전문가가 측정값을 분석하고, 추후 진료에서 소화기내과 전문의가 결과를 함께 검토해 드립니다. 검사 소견은 약물 조정, 추가 검사, 수술에 대한 상담 등 다음 단계를 결정하는 데 도움이 됩니다.",
            ar: "بعد ذلك يحلل اختصاصي القياسات، وسيراجع طبيب الجهاز الهضمي النتائج معك في زيارة متابعة. وتساعد النتائج في تحديد الخطوة التالية: تعديل الأدوية، أو مزيد من الفحوص، أو حديث عن الجراحة.",
          },
        ],
      },
    ],
  },
  {
    slug: "ercp",
    legacyId: "48162",
    group: "procedures",
    title: {
      en: "Understanding ERCP",
      es: "Entienda la CPRE",
      vi: "Tìm hiểu về ERCP",
      ko: "ERCP 시술의 이해",
      ar: "فهم تنظير القنوات الصفراوية والبنكرياسية بالطريق الراجع (ERCP)",
    },
    summary: {
      en: "ERCP pairs endoscopy with X-ray imaging to find blockages in the bile and pancreatic ducts — and treat many of them during the same procedure.",
      es: "La CPRE combina la endoscopia con imágenes de rayos X para encontrar obstrucciones en las vías biliares y el conducto pancreático, y tratar muchas de ellas durante el mismo procedimiento.",
      vi: "ERCP kết hợp nội soi với chụp X-quang để tìm chỗ tắc nghẽn trong đường mật và ống tụy — và điều trị nhiều tắc nghẽn ngay trong cùng thủ thuật.",
      ko: "ERCP는 내시경과 X선 영상을 결합하여 담관과 췌관의 막힘을 찾아내고, 그중 많은 문제를 같은 시술에서 바로 치료합니다.",
      ar: "يجمع إجراء ERCP بين التنظير والتصوير بالأشعة السينية للعثور على الانسدادات في القنوات الصفراوية وقناة البنكرياس — وعلاج كثير منها خلال الإجراء نفسه.",
    },
    sections: [
      {
        paragraphs: [
          {
            en: "Endoscopic retrograde cholangiopancreatography, ERCP for short, is a procedure that examines the drainage ducts of the liver, gallbladder, and pancreas. Bile ducts carry bile from the liver to the intestine; the pancreatic duct does the same for the digestive juices of the pancreas.",
            es: "La colangiopancreatografía retrógrada endoscópica (CPRE, o ERCP por sus siglas en inglés) es un procedimiento que examina los conductos de drenaje del hígado, la vesícula y el páncreas. Las vías biliares llevan la bilis del hígado al intestino; el conducto pancreático hace lo mismo con los jugos digestivos del páncreas.",
            vi: "Nội soi mật tụy ngược dòng, gọi tắt là ERCP, là thủ thuật kiểm tra các ống dẫn lưu của gan, túi mật và tụy. Đường mật đưa mật từ gan xuống ruột; ống tụy làm điều tương tự với dịch tiêu hóa của tụy.",
            ko: "내시경 역행 담췌관조영술(줄여서 ERCP)은 간, 담낭, 췌장의 배출 관들을 검사하는 시술입니다. 담관은 담즙을 간에서 장으로 운반하고, 췌관은 췌장의 소화액에 대해 같은 역할을 합니다.",
            ar: "تنظير القنوات الصفراوية والبنكرياسية بالطريق الراجع، واختصاره ERCP، هو إجراء يفحص قنوات التصريف في الكبد والمرارة والبنكرياس. تنقل القنوات الصفراوية العصارة الصفراوية من الكبد إلى الأمعاء؛ وتفعل قناة البنكرياس الأمر نفسه مع العصارات الهاضمة للبنكرياس.",
          },
          {
            en: "ERCP combines a flexible endoscope with contrast dye and X-ray images to show these ducts clearly. What sets it apart from a scan is that your doctor can treat many problems during the same procedure, not just find them.",
            es: "La CPRE combina un endoscopio flexible con un medio de contraste e imágenes de rayos X para mostrar estos conductos con claridad. Lo que la distingue de un estudio de imagen es que su médico puede tratar muchos problemas durante el mismo procedimiento, no solo encontrarlos.",
            vi: "ERCP kết hợp ống nội soi mềm với thuốc cản quang và hình ảnh X-quang để hiển thị rõ các ống dẫn này. Điều khiến nó khác với một phương pháp chụp chiếu là bác sĩ có thể điều trị nhiều vấn đề ngay trong cùng thủ thuật, chứ không chỉ phát hiện ra chúng.",
            ko: "ERCP는 유연한 내시경에 조영제와 X선 영상을 결합하여 이 관들을 선명하게 보여 줍니다. 단순한 영상 검사와 다른 점은, 의사가 문제를 발견하는 데 그치지 않고 같은 시술 중에 많은 문제를 치료할 수 있다는 것입니다.",
            ar: "يجمع ERCP بين منظار مرن وصبغة تباين وصور بالأشعة السينية لإظهار هذه القنوات بوضوح. وما يميزه عن الفحص التصويري هو أن طبيبك يستطيع علاج كثير من المشكلات خلال الإجراء نفسه، لا مجرد العثور عليها.",
          },
        ],
      },
      {
        heading: {
          en: "Why it is recommended",
          es: "Por qué se recomienda",
          vi: "Vì sao được đề nghị thực hiện",
          ko: "권장되는 이유",
          ar: "لماذا يوصى به",
        },
        paragraphs: [
          {
            en: "ERCP is used most often when a duct is blocked or narrowed. Common reasons include gallstones that have moved into the bile duct, jaundice (a yellowing of the skin or eyes), bile leaks after gallbladder surgery, narrowing caused by inflammation or a tumor, and certain problems of the pancreas.",
            es: "La CPRE se usa con mayor frecuencia cuando un conducto está obstruido o estrechado. Las razones comunes incluyen cálculos biliares que pasaron a la vía biliar, ictericia (un color amarillento de la piel o de los ojos), fugas de bilis después de una cirugía de vesícula, estrechamientos causados por inflamación o por un tumor, y ciertos problemas del páncreas.",
            vi: "ERCP thường được dùng nhất khi một ống dẫn bị tắc hoặc bị hẹp. Các lý do phổ biến gồm sỏi mật rơi vào ống mật, vàng da (da hoặc mắt chuyển màu vàng), rò rỉ mật sau phẫu thuật cắt túi mật, hẹp ống do viêm hoặc do khối u, và một số vấn đề của tụy.",
            ko: "ERCP는 관이 막히거나 좁아졌을 때 가장 많이 사용됩니다. 흔한 이유로는 담석이 담관으로 이동한 경우, 황달(피부나 눈이 노랗게 변하는 것), 담낭 수술 후 담즙 누출, 염증이나 종양으로 인한 협착, 그리고 췌장의 특정 문제가 있습니다.",
            ar: "يُستخدم ERCP في أغلب الأحيان عندما تكون إحدى القنوات مسدودة أو ضيقة. ومن الأسباب الشائعة حصوات المرارة التي انتقلت إلى القناة الصفراوية، واليرقان (اصفرار الجلد أو العينين)، وتسرب العصارة الصفراوية بعد جراحة المرارة، والتضيق الناجم عن التهاب أو ورم، وبعض مشكلات البنكرياس.",
          },
          {
            en: "During the procedure, the doctor can remove stones, widen the duct opening, place a small tube called a stent to keep a duct draining, or take tissue samples.",
            es: "Durante el procedimiento, el médico puede retirar cálculos, ampliar la abertura del conducto, colocar un pequeño tubo llamado stent para que el conducto siga drenando, o tomar muestras de tejido.",
            vi: "Trong thủ thuật, bác sĩ có thể lấy sỏi ra, mở rộng lỗ của ống dẫn, đặt một ống nhỏ gọi là stent để giữ cho ống dẫn tiếp tục lưu thông, hoặc lấy mẫu mô.",
            ko: "시술 중에 의사는 결석을 제거하거나, 관의 입구를 넓히거나, 관이 계속 배액되도록 스텐트라는 작은 관을 넣거나, 조직 검체를 채취할 수 있습니다.",
            ar: "خلال الإجراء، يمكن للطبيب إزالة الحصوات، أو توسيع فتحة القناة، أو وضع أنبوب صغير يُسمى الدعامة للحفاظ على تصريف القناة، أو أخذ عينات نسيجية.",
          },
        ],
      },
      {
        heading: {
          en: "How to prepare",
          es: "Cómo prepararse",
          vi: "Cách chuẩn bị",
          ko: "준비 방법",
          ar: "كيف تستعد",
        },
        paragraphs: [
          {
            en: "You will fast for several hours beforehand. Tell your care team about all of your medicines, especially blood thinners, and about any allergies, including past reactions to contrast dye. Because X-rays are used, let the team know if there is any chance you are pregnant, and arrange for someone to take you home.",
            es: "Ayunará durante varias horas antes. Informe a su equipo de atención sobre todos sus medicamentos, en especial los anticoagulantes, y sobre cualquier alergia, incluidas reacciones previas al medio de contraste. Como se usan rayos X, avise al equipo si existe alguna posibilidad de embarazo, y organice que alguien le lleve a casa.",
            vi: "Quý vị sẽ nhịn ăn trong vài giờ trước đó. Hãy cho đội ngũ chăm sóc biết tất cả các thuốc quý vị đang dùng, đặc biệt là thuốc chống đông máu, và mọi tình trạng dị ứng, kể cả các phản ứng trước đây với thuốc cản quang. Vì có sử dụng tia X, hãy báo cho đội ngũ nếu có bất kỳ khả năng nào quý vị đang mang thai, và sắp xếp người đưa quý vị về nhà.",
            ko: "시술 전 몇 시간 동안 금식합니다. 복용 중인 모든 약, 특히 항응고제와 모든 알레르기(과거 조영제 반응 포함)를 진료팀에 알려 주십시오. X선을 사용하므로 임신 가능성이 조금이라도 있으면 진료팀에 알리시고, 집까지 데려다줄 사람을 준비하십시오.",
            ar: "ستصوم عدة ساعات قبل الإجراء. أخبر فريق الرعاية بجميع أدويتك، وخاصة مميعات الدم، وبأي حساسية لديك، بما في ذلك أي تفاعلات سابقة مع صبغة التباين. ولأن الأشعة السينية تُستخدم، أعلم الفريق إن كان هناك أي احتمال للحمل، ورتب من يقلك إلى المنزل.",
          },
        ],
      },
      {
        heading: {
          en: "During the procedure",
          es: "Durante el procedimiento",
          vi: "Trong khi làm thủ thuật",
          ko: "시술 중",
          ar: "أثناء الإجراء",
        },
        paragraphs: [
          {
            en: "ERCP is done with deep sedation or anesthesia, so you rest comfortably throughout. While you lie on your side or stomach, the endoscope is passed through your mouth to the point where the ducts empty into the intestine. A slender catheter is guided into the duct, contrast dye is injected, and X-ray pictures reveal any blockage; treatment follows in the same session as needed. Depending on what is done, the procedure may take from about half an hour to well over an hour.",
            es: "La CPRE se realiza con sedación profunda o anestesia, de modo que usted descansa cómodamente todo el tiempo. Mientras está acostado de lado o boca abajo, el endoscopio se pasa por la boca hasta el punto donde los conductos desembocan en el intestino. Un catéter delgado se guía hacia el conducto, se inyecta el medio de contraste y las imágenes de rayos X revelan cualquier obstrucción; el tratamiento se realiza en la misma sesión según se necesite. Dependiendo de lo que se haga, el procedimiento puede tomar desde una media hora hasta bastante más de una hora.",
            vi: "ERCP được thực hiện với an thần sâu hoặc gây mê, nên quý vị nghỉ ngơi thoải mái trong suốt thủ thuật. Trong khi quý vị nằm nghiêng hoặc nằm sấp, ống nội soi được đưa qua miệng đến vị trí các ống dẫn đổ vào ruột. Một ống thông mảnh được luồn vào ống dẫn, thuốc cản quang được bơm vào, và hình ảnh X-quang cho thấy bất kỳ chỗ tắc nghẽn nào; việc điều trị được thực hiện trong cùng buổi nếu cần. Tùy theo những gì được thực hiện, thủ thuật có thể kéo dài từ khoảng nửa giờ đến hơn một giờ nhiều.",
            ko: "ERCP는 깊은 진정 또는 마취 상태에서 진행되므로 시술 내내 편안하게 쉬게 됩니다. 옆으로 눕거나 엎드린 자세에서 내시경을 입을 통해 관들이 장으로 이어지는 지점까지 넣습니다. 가는 카테터를 관 안으로 진입시켜 조영제를 주입하면 X선 영상에 막힌 부위가 드러나고, 필요한 치료는 같은 시술에서 이어집니다. 시행 내용에 따라 시술은 약 30분에서 한 시간을 훌쩍 넘길 수도 있습니다.",
            ar: "يُجرى ERCP تحت تهدئة عميقة أو تخدير، لذا تستريح بارتياح طوال الوقت. وبينما تستلقي على جانبك أو بطنك، يُمرر المنظار عبر فمك إلى النقطة التي تصب فيها القنوات في الأمعاء. تُوجه قسطرة رفيعة إلى داخل القناة، وتُحقن صبغة التباين، فتكشف صور الأشعة السينية أي انسداد؛ ويُجرى العلاج في الجلسة نفسها حسب الحاجة. وتبعًا لما يُجرى، قد يستغرق الإجراء من نحو نصف ساعة إلى ما يزيد كثيرًا على الساعة.",
          },
        ],
      },
      {
        heading: {
          en: "Afterward",
          es: "Después del procedimiento",
          vi: "Sau thủ thuật",
          ko: "시술 후",
          ar: "بعد الإجراء",
        },
        paragraphs: [
          {
            en: "You will be observed while the sedation wears off. Recovery is a little longer than after a routine endoscopy, and some patients stay overnight for observation. A sore throat and some bloating are common and pass.",
            es: "Se le observará mientras pasa el efecto de la sedación. La recuperación es un poco más larga que después de una endoscopia de rutina, y algunos pacientes se quedan una noche en observación. La garganta irritada y algo de inflamación son comunes y desaparecen.",
            vi: "Quý vị sẽ được theo dõi trong khi thuốc an thần hết tác dụng. Thời gian hồi phục lâu hơn một chút so với nội soi thông thường, và một số bệnh nhân ở lại qua đêm để theo dõi. Đau họng và hơi đầy bụng là thường gặp và sẽ hết.",
            ko: "진정 효과가 사라지는 동안 경과를 관찰받습니다. 회복은 일반 내시경 검사보다 조금 더 오래 걸리며, 일부 환자분은 관찰을 위해 하룻밤 입원하기도 합니다. 목 아픔과 약간의 더부룩함은 흔하며 곧 사라집니다.",
            ar: "ستخضع للمراقبة ريثما يزول مفعول التهدئة. والتعافي أطول قليلًا منه بعد التنظير الاعتيادي، ويبقى بعض المرضى ليلة للمراقبة. ومن الشائع الشعور بألم في الحلق وبعض الانتفاخ، ثم يزولان.",
          },
          {
            en: "Because ERCP is more involved than other endoscopic exams, your doctor will go over its specific risks with you beforehand; the most important one to know about is pancreatitis, an inflammation of the pancreas. Contact your care team promptly if you develop worsening abdominal pain, fever, chills, or vomiting after you go home. Results and next steps are explained once the findings are clear.",
            es: "Como la CPRE es más compleja que otros exámenes endoscópicos, su médico repasará con usted sus riesgos específicos antes del procedimiento; el más importante de conocer es la pancreatitis, una inflamación del páncreas. Comuníquese pronto con su equipo de atención si presenta dolor abdominal que empeora, fiebre, escalofríos o vómitos después de volver a casa. Los resultados y los siguientes pasos se explican una vez que los hallazgos están claros.",
            vi: "Vì ERCP phức tạp hơn các thủ thuật nội soi khác, bác sĩ sẽ trao đổi trước với quý vị về các nguy cơ riêng của nó; nguy cơ quan trọng nhất cần biết là viêm tụy, tức tình trạng tụy bị viêm. Hãy liên hệ ngay với đội ngũ chăm sóc nếu quý vị bị đau bụng ngày càng nặng, sốt, ớn lạnh hoặc nôn sau khi về nhà. Kết quả và các bước tiếp theo sẽ được giải thích khi các phát hiện đã rõ ràng.",
            ko: "ERCP는 다른 내시경 검사보다 복잡한 시술이므로, 의사가 사전에 이 시술 고유의 위험에 대해 설명해 드립니다. 그중 가장 중요한 것은 췌장에 염증이 생기는 췌장염입니다. 귀가 후 복통 악화, 발열, 오한, 구토가 나타나면 즉시 진료팀에 연락하십시오. 결과와 다음 단계는 소견이 명확해진 후에 설명해 드립니다.",
            ar: "ولأن ERCP أكثر تعقيدًا من فحوص التنظير الأخرى، سيستعرض معك طبيبك مخاطره الخاصة مسبقًا؛ وأهمها التهاب البنكرياس. اتصل بفريق الرعاية فورًا إذا أُصبت بعد عودتك إلى المنزل بألم بطني يزداد سوءًا، أو حمى، أو قشعريرة، أو قيء. وتُشرح النتائج والخطوات التالية فور اتضاح المعطيات.",
          },
        ],
      },
    ],
  },
  {
    slug: "bowel-preparation",
    legacyId: "48163",
    group: "procedures",
    title: {
      en: "Understanding Bowel Preparation",
      es: "Entienda la preparación intestinal",
      vi: "Tìm hiểu về chuẩn bị ruột",
      ko: "장 정결의 이해",
      ar: "فهم تحضير الأمعاء",
    },
    summary: {
      en: "A clean colon is what makes a colonoscopy accurate. Learn how the prep works, what to eat and drink, and how to finish it successfully.",
      es: "Un colon limpio es lo que hace precisa una colonoscopia. Conozca cómo funciona la preparación, qué comer y beber, y cómo completarla con éxito.",
      vi: "Đại tràng sạch là điều làm cho nội soi đại tràng chính xác. Hãy tìm hiểu cách thuốc chuẩn bị ruột hoạt động, nên ăn uống gì, và cách hoàn thành việc chuẩn bị một cách thành công.",
      ko: "대장이 깨끗해야 대장내시경 검사가 정확해집니다. 정결제가 어떻게 작용하는지, 무엇을 먹고 마셔야 하는지, 어떻게 하면 성공적으로 마칠 수 있는지 알아보십시오.",
      ar: "القولون النظيف هو ما يجعل تنظير القولون دقيقًا. تعرف على كيفية عمل التحضير، وما تأكله وتشربه، وكيف تكمله بنجاح.",
    },
    sections: [
      {
        paragraphs: [
          {
            en: "Bowel preparation, or the prep, is the process of emptying and cleaning the colon before a colonoscopy. It combines a short period of diet changes with a prescribed laxative solution that flushes the colon clear.",
            es: "La preparación intestinal es el proceso de vaciar y limpiar el colon antes de una colonoscopia. Combina un periodo corto de cambios en la dieta con una solución laxante recetada que deja el colon limpio.",
            vi: "Chuẩn bị ruột là quá trình làm rỗng và làm sạch đại tràng trước khi nội soi đại tràng. Nó kết hợp một giai đoạn ngắn thay đổi chế độ ăn với một dung dịch nhuận tràng theo toa giúp tống sạch đại tràng.",
            ko: "장 정결이란 대장내시경 검사 전에 대장을 비우고 깨끗하게 하는 과정입니다. 짧은 기간의 식이 조절과 대장을 씻어 내는 처방 하제 용액을 병행합니다.",
            ar: "تحضير الأمعاء هو عملية إفراغ القولون وتنظيفه قبل تنظير القولون. ويجمع بين فترة قصيرة من تغييرات النظام الغذائي ومحلول ملين موصوف يغسل القولون تمامًا.",
          },
          {
            en: "It is fair to say the prep is most people's least favorite part of a colonoscopy. It is also the part that matters most: a clean colon lets your gastroenterologist see small polyps and subtle changes, while a poorly cleaned one can hide them or mean the exam has to be repeated.",
            es: "Es justo decir que la preparación es la parte menos querida de la colonoscopia para la mayoría de las personas. También es la parte que más importa: un colon limpio permite a su gastroenterólogo ver pólipos pequeños y cambios sutiles, mientras que un colon mal limpiado puede ocultarlos u obligar a repetir el examen.",
            vi: "Công bằng mà nói, chuẩn bị ruột là phần mà hầu hết mọi người ít thích nhất của nội soi đại tràng. Nhưng đó cũng là phần quan trọng nhất: đại tràng sạch giúp bác sĩ chuyên khoa tiêu hóa nhìn thấy các polyp nhỏ và những thay đổi khó nhận ra, trong khi đại tràng làm sạch kém có thể che khuất chúng hoặc khiến phải làm lại cuộc kiểm tra.",
            ko: "장 정결이 대장내시경 검사에서 사람들이 가장 꺼리는 부분이라는 것은 사실입니다. 하지만 가장 중요한 부분이기도 합니다. 대장이 깨끗하면 소화기내과 전문의가 작은 용종과 미묘한 변화까지 볼 수 있지만, 제대로 비워지지 않은 대장은 이를 가리거나 검사를 다시 받아야 하는 상황을 만들 수 있습니다.",
            ar: "من الإنصاف القول إن التحضير هو الجزء الأقل تفضيلًا لدى معظم الناس من تنظير القولون. لكنه أيضًا الجزء الأكثر أهمية: فالقولون النظيف يتيح لطبيب الجهاز الهضمي رؤية السلائل الصغيرة والتغيرات الدقيقة، بينما قد يخفيها القولون سيئ التنظيف أو يستوجب إعادة الفحص.",
          },
        ],
      },
      {
        heading: {
          en: "Changing what you eat",
          es: "Los cambios en la alimentación",
          vi: "Thay đổi chế độ ăn",
          ko: "식단 조절",
          ar: "تغيير ما تأكله",
        },
        paragraphs: [
          {
            en: "A few days before the exam, your instructions may ask you to avoid high-fiber foods such as seeds, nuts, corn, and raw vegetables.",
            es: "Unos días antes del examen, sus instrucciones pueden pedirle evitar alimentos altos en fibra, como semillas, nueces, maíz y verduras crudas.",
            vi: "Vài ngày trước cuộc kiểm tra, hướng dẫn của quý vị có thể yêu cầu tránh các thực phẩm nhiều chất xơ như các loại hạt nhỏ, hạt cứng, bắp và rau sống.",
            ko: "검사 며칠 전부터 씨앗, 견과류, 옥수수, 생채소처럼 섬유질이 많은 음식을 피하라는 안내를 받을 수 있습니다.",
            ar: "قبل الفحص بأيام قليلة، قد تطلب منك تعليماتك تجنب الأطعمة الغنية بالألياف مثل البذور والمكسرات والذرة والخضروات النيئة.",
          },
          {
            en: "The day before, you will switch to clear liquids only: water, broth, clear juices without pulp, plain gelatin, and coffee or tea without milk. Skip anything colored red or purple, which can be mistaken for blood during the exam, and avoid alcohol.",
            es: "El día anterior pasará a tomar únicamente líquidos claros: agua, caldo, jugos claros sin pulpa, gelatina sencilla, y café o té sin leche. Evite todo lo de color rojo o morado, que puede confundirse con sangre durante el examen, y no tome alcohol.",
            vi: "Ngày hôm trước, quý vị sẽ chuyển sang chỉ dùng chất lỏng trong: nước, nước dùng, các loại nước ép trong không có tép, thạch gelatin đơn giản, và cà phê hoặc trà không sữa. Bỏ qua mọi thứ có màu đỏ hoặc tím, vì chúng có thể bị nhầm với máu trong lúc kiểm tra, và tránh rượu bia.",
            ko: "전날에는 맑은 액체만 섭취합니다. 물, 맑은 육수, 과육 없는 맑은 주스, 순수한 젤라틴, 우유를 넣지 않은 커피나 차가 이에 해당합니다. 빨간색이나 보라색이 나는 것은 검사 중에 피로 오인될 수 있으므로 피하고, 술도 삼가십시오.",
            ar: "في اليوم السابق ستنتقل إلى السوائل الصافية فقط: الماء، والمرق، والعصائر الصافية بلا لب، والجيلاتين السادة، والقهوة أو الشاي دون حليب. تجنب كل ما لونه أحمر أو أرجواني، إذ قد يُلتبس بالدم أثناء الفحص، وامتنع عن الكحول.",
          },
        ],
      },
      {
        heading: {
          en: "Taking your prep",
          es: "Cómo tomar su preparación",
          vi: "Cách uống thuốc chuẩn bị ruột",
          ko: "정결제 복용",
          ar: "تناول محلول التحضير",
        },
        paragraphs: [
          {
            en: "Your prescribed prep is usually taken in two parts: the first dose the evening before, and the second dose several hours before your procedure. This split schedule cleans the colon best, even though it can mean an early alarm; set one, and take the second dose on time.",
            es: "La preparación recetada suele tomarse en dos partes: la primera dosis la noche anterior y la segunda varias horas antes del procedimiento. Este esquema dividido es el que mejor limpia el colon, aunque implique poner una alarma temprano; póngala y tome la segunda dosis a tiempo.",
            vi: "Thuốc chuẩn bị ruột theo toa thường được uống làm hai phần: liều thứ nhất vào buổi tối hôm trước, và liều thứ hai vài giờ trước thủ thuật. Lịch chia đôi này làm sạch đại tràng tốt nhất, dù có thể đồng nghĩa với việc phải đặt báo thức dậy sớm; hãy đặt báo thức và uống liều thứ hai đúng giờ.",
            ko: "처방받은 정결제는 보통 두 번에 나누어 복용합니다. 첫 번째는 전날 저녁에, 두 번째는 시술 몇 시간 전에 복용합니다. 이렇게 나누어 복용하는 방식이 대장을 가장 깨끗하게 만드는데, 이른 알람이 필요할 수 있습니다. 알람을 맞추고 두 번째 복용분을 제시간에 드십시오.",
            ar: "يُؤخذ محلول التحضير الموصوف عادة على جزأين: الجرعة الأولى في مساء اليوم السابق، والثانية قبل الإجراء بعدة ساعات. وهذا الجدول المقسم ينظف القولون على أفضل وجه، حتى وإن كان يعني ضبط منبه مبكر؛ فاضبطه وتناول الجرعة الثانية في موعدها.",
          },
          {
            en: "Expect frequent, urgent, watery bowel movements within an hour or so of starting, so plan to stay near a bathroom. Chilling the solution, drinking it through a straw, and sipping steadily rather than gulping all make it easier. If you feel nauseated, slow down, take a short break, and then continue.",
            es: "Espere evacuaciones frecuentes, urgentes y líquidas alrededor de una hora después de comenzar, así que planee estar cerca de un baño. Enfriar la solución, beberla con una pajilla y tomarla a sorbos constantes en lugar de apurarla la hacen más llevadera. Si siente náuseas, vaya más despacio, tome un descanso corto y luego continúe.",
            vi: "Hãy chuẩn bị tinh thần cho việc đi tiêu thường xuyên, gấp, phân lỏng trong khoảng một giờ sau khi bắt đầu, nên hãy dự định ở gần nhà vệ sinh. Làm lạnh dung dịch, uống qua ống hút, và nhấp từng ngụm đều đặn thay vì uống ừng ực đều giúp việc uống dễ dàng hơn. Nếu thấy buồn nôn, hãy uống chậm lại, nghỉ một lát rồi tiếp tục.",
            ko: "복용을 시작하고 한 시간 안팎이면 급하고 잦은 물설사가 시작되므로 화장실 가까이에 있을 수 있도록 계획하십시오. 용액을 차게 하고, 빨대로 마시고, 한꺼번에 들이켜기보다 꾸준히 조금씩 마시면 한결 수월합니다. 메스꺼우면 속도를 늦추고 잠깐 쉬었다가 다시 이어 가십시오.",
            ar: "توقع تبرزًا متكررًا وملحًا ومائي القوام في غضون ساعة تقريبًا من البدء، فخطط للبقاء قرب حمام. وتبريد المحلول، وشربه بالشفاطة، وارتشافه باطراد بدلًا من جرعه دفعة واحدة، كلها تجعله أسهل. وإذا شعرت بالغثيان، فتمهل، وخذ استراحة قصيرة، ثم واصل.",
          },
          {
            en: "Keep drinking the clear liquids your instructions allow so you stay hydrated; the prep works best, and you will feel best, when you do. Stop all liquids, including the prep, at the cutoff time your care team gives you before the procedure.",
            es: "Siga bebiendo los líquidos claros que sus instrucciones permitan para mantenerse hidratado; la preparación funciona mejor, y usted se sentirá mejor, si lo hace. Suspenda todos los líquidos, incluida la preparación, a la hora límite que su equipo de atención le indique antes del procedimiento.",
            vi: "Hãy tiếp tục uống các chất lỏng trong mà hướng dẫn cho phép để giữ đủ nước; thuốc chuẩn bị ruột phát huy hiệu quả tốt nhất, và quý vị cũng sẽ cảm thấy dễ chịu nhất, khi làm vậy. Ngừng tất cả chất lỏng, kể cả thuốc chuẩn bị ruột, vào giờ giới hạn mà đội ngũ chăm sóc đưa ra trước thủ thuật.",
            ko: "탈수를 막기 위해 안내문에서 허용하는 맑은 액체를 계속 마시십시오. 그래야 정결제가 가장 잘 듣고 몸 상태도 가장 좋습니다. 시술 전 진료팀이 알려 준 마감 시각이 되면 정결제를 포함한 모든 액체 섭취를 중단하십시오.",
            ar: "واصل شرب السوائل الصافية التي تسمح بها تعليماتك حتى تبقى رطبًا؛ فالتحضير يعمل على أفضل نحو، وستشعر أنت بأفضل حال، عندما تفعل ذلك. وأوقف جميع السوائل، بما فيها محلول التحضير، عند الموعد النهائي الذي يحدده لك فريق الرعاية قبل الإجراء.",
          },
        ],
      },
      {
        heading: {
          en: "Common questions",
          es: "Preguntas frecuentes",
          vi: "Các câu hỏi thường gặp",
          ko: "자주 묻는 질문",
          ar: "أسئلة شائعة",
        },
        paragraphs: [
          {
            en: "How do you know it worked? By the end, your bowel movements should look like clear or pale yellow liquid. If they are still brown or cloudy, finish the remaining prep and mention it when you arrive.",
            es: "¿Cómo saber si funcionó? Al final, sus evacuaciones deben verse como un líquido claro o amarillo pálido. Si siguen siendo de color marrón o turbias, termine la preparación restante y coméntelo al llegar.",
            vi: "Làm sao biết thuốc đã có tác dụng? Đến cuối, phân của quý vị phải trông như chất lỏng trong hoặc vàng nhạt. Nếu vẫn còn màu nâu hoặc đục, hãy uống nốt phần thuốc còn lại và báo lại khi quý vị đến nơi.",
            ko: "효과가 있었는지 어떻게 알 수 있을까요? 끝날 무렵에는 변이 맑거나 옅은 노란색 액체처럼 보여야 합니다. 여전히 갈색이거나 탁하다면 남은 정결제를 마저 복용하고 도착했을 때 말씀해 주십시오.",
            ar: "كيف تعرف أن التحضير نجح؟ في النهاية، ينبغي أن يبدو برازك كسائل صافٍ أو أصفر باهت. وإذا ظل بنيًا أو عكرًا، فأكمل ما تبقى من التحضير واذكر ذلك عند وصولك.",
          },
          {
            en: "What about your medicines? Ask your care team which morning medicines to take with a small sip of water. Blood thinners and diabetes medicines often need special timing, so bring them up when your colonoscopy is scheduled rather than the night before.",
            es: "¿Y sus medicamentos? Pregunte a su equipo de atención qué medicamentos de la mañana puede tomar con un pequeño sorbo de agua. Los anticoagulantes y los medicamentos para la diabetes suelen requerir horarios especiales, así que menciónelos cuando se programe su colonoscopia y no la noche anterior.",
            vi: "Còn thuốc của quý vị thì sao? Hãy hỏi đội ngũ chăm sóc xem những thuốc buổi sáng nào có thể uống với một ngụm nước nhỏ. Thuốc chống đông máu và thuốc tiểu đường thường cần sắp xếp giờ dùng riêng, vì vậy hãy nêu vấn đề này ngay khi đặt lịch nội soi đại tràng, đừng đợi đến đêm hôm trước.",
            ko: "복용 중인 약은 어떻게 할까요? 아침 약 중 어떤 것을 물 한 모금과 함께 복용해도 되는지 진료팀에 문의하십시오. 항응고제와 당뇨병 약은 복용 시간을 따로 조정해야 하는 경우가 많으므로, 전날 밤이 아니라 대장내시경 검사 일정을 잡을 때 미리 말씀해 주십시오.",
            ar: "وماذا عن أدويتك؟ اسأل فريق الرعاية عن أدوية الصباح التي يمكن تناولها مع رشفة ماء صغيرة. وكثيرًا ما تحتاج مميعات الدم وأدوية السكري إلى توقيت خاص، فاذكرها عند تحديد موعد تنظير القولون لا في الليلة السابقة له.",
          },
          {
            en: "And if you cannot finish? If you vomit repeatedly or truly cannot drink any more, contact your care team before your appointment instead of simply skipping doses; they will tell you how to proceed.",
            es: "¿Y si no puede terminarla? Si vomita varias veces o de verdad no puede beber más, comuníquese con su equipo de atención antes de su cita en lugar de simplemente saltarse dosis; ellos le dirán cómo proceder.",
            vi: "Và nếu quý vị không thể uống hết? Nếu quý vị nôn nhiều lần hoặc thật sự không thể uống thêm được nữa, hãy liên hệ với đội ngũ chăm sóc trước giờ hẹn thay vì tự ý bỏ liều; họ sẽ hướng dẫn quý vị cách xử lý.",
            ko: "다 마시지 못하면 어떻게 할까요? 여러 번 토하거나 정말 더 이상 마실 수 없다면, 임의로 복용을 건너뛰지 말고 예약 시간 전에 진료팀에 연락하십시오. 어떻게 해야 하는지 알려 드립니다.",
            ar: "وإن لم تستطع إكماله؟ إذا تقيأت مرارًا أو عجزت فعلًا عن شرب المزيد، فاتصل بفريق الرعاية قبل موعدك بدلًا من تخطي الجرعات ببساطة؛ وسيخبرونك كيف تتصرف.",
          },
        ],
      },
    ],
  },
];
