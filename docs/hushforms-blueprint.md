# Hushforms blueprint: appointment request and new patient packet

This is what an authorized clinic user needs to build the clinic's two online forms in Hushmail for
Healthcare, in English and Spanish, and to prove they work before westchasegi.com links to them.
The website never receives an answer: it only links to the published forms.

The clinic's earlier packet links (`37276-new-pt-packet-form-english` and `-spanish`) returned 404,
"No such form", on December 27, 2026. Both forms below are therefore new.

The field tables match the clickable demo on the Preview site, `/preview/forms/appointment-request/en`
and `/preview/forms/new-patient/en` (`/es` for Spanish). The demo's questions live in
`src/site/preview-forms/fields.ts`.

## Before building

The clinic confirms each of these. Without active Hushmail for Healthcare access and a signed HIPAA
Business Associate Agreement (BAA), neither form runs on the live website, which then offers call,
text, the eClinicalWorks patient portal, and front-desk paperwork.

- [ ] The Hushmail for Healthcare account is active, and someone at the clinic can sign in.
- [ ] A signed HIPAA BAA with Hushmail is on file.
- [ ] The plan has room for four forms: two forms in two languages.
- [ ] One approved inbox receives the submissions.
- [ ] A primary person and a backup watch that inbox, at an agreed frequency.
- [ ] There is an agreed way to track callbacks. Hushmail delivers a message, not a queue with statuses.
- [ ] New-submission alerts to staff contain no patient information.

## Decisions the clinic still has to make

The demo shows placeholders for these. None of its wording is approved legal or clinical text.

| Decision | Why it is open |
| --- | --- |
| Official wording for the HIPAA notice, financial and cancellation policy, and consent to treat | The demo shows titles only. The clinic or its counsel supplies the text, in both languages |
| Signature method | A typed name works through a public link. Hushmail's own Signature field does not: the patient enters an email address and is [emailed a private copy to fill out](https://help.hushmail.com/article/327-send-an-e-signature-request), so every patient would need an email address, which is optional below |
| ID and insurance card photos | The demo does not ask for uploads. If the clinic wants them, it decides which images, who sees them, and how long they are kept |
| Spanish clinical review | A qualified reviewer approves the Spanish questions, conditions, and legal text before publishing |
| Clinical questions | A clinician confirms the condition list and what "Yes" to blood thinners or allergies should trigger |
| Text-message permission | The clinic approves the wording if it plans to text patients who answer "Yes" |
| Retention | How long submissions stay in Hushmail, and who moves them to the chart |

## Form 1: Appointment Request / Solicitud de cita

One page. The demo opens with this notice: "For non-urgent requests only. Medical emergency? Call
911." / "Solo para solicitudes no urgentes. ¿Emergencia médica? Llame al 911."

| # | English label | Spanish label | Type | Required | Rules and choices |
| --- | --- | --- | --- | --- | --- |
| 1 | Are you a new or existing patient? | ¿Es paciente nuevo o actual? | One choice | Yes | New patient / Paciente nuevo; Existing patient / Paciente actual |
| 2 | Full name | Nombre completo | Short text | Yes | — |
| 3 | Date of birth | Fecha de nacimiento | Date | Yes | Not in the future |
| 4 | Callback phone number | Teléfono para devolverle la llamada | Phone | Yes | 10-digit US number, any common punctuation |
| 5 | Email address | Correo electrónico | Email | No | Valid email format |
| 6 | Preferred office | Oficina de preferencia | One choice | Yes | Tampa (Sheldon Rd); Lutz (Van Dyke Rd); Either office / Cualquiera de las dos |
| 7 | Preferred callback window | Horario preferido para la llamada | Drop-down | No | Morning / Por la mañana; Afternoon / Por la tarde; Any time / A cualquier hora |
| 8 | Preferred provider | Profesional de preferencia | Drop-down | No | First available / Primer horario disponible; John Chang, MD, FACG; Amir Awad, MD; Alfredo Mendoza, MD, MS; Yanessa Ricardo, MSN, APRN, FNP-C; Taylor Emmerman, MSN, APRN, FNP-C |
| 9 | Insurance plan or carrier | Plan o compañía de seguro | Short text | No | — |
| 10 | Brief reason for visit | Motivo breve de la visita | Long text | No | — |
| 11 | I understand this form is for non-urgent requests only, and my appointment is not confirmed until scheduling staff call me back. | Entiendo que este formulario es solo para solicitudes no urgentes y que mi cita no está confirmada hasta que el personal de citas me devuelva la llamada. | Checkbox | Yes | Must be checked |

## Form 2: New Patient Registration Packet / Paquete de registro para pacientes nuevos

Five sections. A field with a "Shown when" rule uses Hushmail's
[conditional visibility](https://help.hushmail.com/article/339-use-conditional-visibility-in-your-web-form):
the question that controls it must come first, and a required field is only required while it is
visible.

### Step 1: Patient Details & Contact Preferences / Datos del paciente y preferencias de contacto

| # | English label | Spanish label | Type | Required | Rules and choices |
| --- | --- | --- | --- | --- | --- |
| 1 | Legal first name | Nombre legal | Short text | Yes | — |
| 2 | Legal last name | Apellido legal | Short text | Yes | — |
| 3 | Date of birth | Fecha de nacimiento | Date | Yes | Not in the future |
| 4 | Administrative sex | Sexo administrativo | Drop-down | Yes | Female / Femenino; Male / Masculino; Other or unspecified / Otro o sin especificar |
| 5 | Preferred language | Idioma de preferencia | Drop-down | No | English; Español; Tiếng Việt; 한국어; العربية; Other / Otro |
| 6 | Street address | Dirección | Short text | Yes | — |
| 7 | City | Ciudad | Short text | Yes | — |
| 8 | State | Estado | Short text | Yes | — |
| 9 | ZIP code | Código postal | Short text | Yes | 5 digits, or ZIP+4 |
| 10 | Primary phone number | Teléfono principal | Phone | Yes | 10-digit US number, any common punctuation |
| 11 | May we contact you by text message? | ¿Podemos comunicarnos con usted por mensaje de texto? | One choice | No | Yes / Sí; No |
| 12 | Email address | Correo electrónico | Email | No | Valid email format |

### Step 2: Emergency Contact / Contacto de emergencia

| # | English label | Spanish label | Type | Required | Rules and choices |
| --- | --- | --- | --- | --- | --- |
| 1 | Full name | Nombre completo | Short text | Yes | — |
| 2 | Relationship to patient | Relación con el paciente | Short text | Yes | — |
| 3 | Phone number | Número de teléfono | Phone | Yes | 10-digit US number, any common punctuation |

### Step 3: Insurance & Referring Provider / Seguro médico y médico remitente

| # | English label | Spanish label | Type | Required | Rules and choices |
| --- | --- | --- | --- | --- | --- |
| 1 | Primary coverage | Cobertura principal | One choice | Yes | Insurance / Seguro médico; Self-pay / Pago por cuenta propia |
| 2 | Primary insurance carrier | Compañía de seguro principal | Short text | Yes | Shown when "Primary coverage" is "Insurance" |
| 3 | Member ID | Número de miembro | Short text | Yes | Shown when "Primary coverage" is "Insurance" |
| 4 | Group number | Número de grupo | Short text | No | Shown when "Primary coverage" is "Insurance" |
| 5 | Policyholder name | Nombre del titular de la póliza | Short text | Yes | Shown when "Primary coverage" is "Insurance" |
| 6 | Policyholder relationship to patient | Relación del titular con usted | Short text | Yes | Shown when "Primary coverage" is "Insurance" |
| 7 | Secondary insurance carrier | Compañía de seguro secundaria | Short text | No | Shown when "Primary coverage" is "Insurance" |
| 8 | Secondary member ID | Número de miembro secundario | Short text | No | Shown when "Primary coverage" is "Insurance" |
| 9 | Referring physician or primary care provider | Médico remitente o de cabecera | Short text | No | — |
| 10 | Their phone number | Teléfono de ese médico | Phone | No | 10-digit US number, any common punctuation |
| 11 | Primary reason for visit | Motivo principal de la visita | Long text | No | — |

### Step 4: GI Medical History, Medications & Allergies / Antecedentes médicos, medicamentos y alergias

| # | English label | Spanish label | Type | Required | Rules and choices |
| --- | --- | --- | --- | --- | --- |
| 1 | Have you had any of these? Check all that apply. | ¿Ha tenido alguna de estas condiciones? Marque todas las que correspondan. | Checkboxes | No | The eight conditions listed below this table |
| 2 | Prior GI procedures or surgeries | Procedimientos digestivos o cirugías anteriores | Long text | No | — |
| 3 | Current medications | Medicamentos actuales | Long text | No | — |
| 4 | Do you have any drug, food or latex allergies? | ¿Tiene alergias a medicamentos, alimentos o látex? | One choice | Yes | None known / Ninguna conocida; Yes / Sí |
| 5 | Allergy details | Detalles de las alergias | Long text | Yes | Shown when "Do you have any drug, food or latex allergies?" is "Yes" |

The conditions, in order:

| English | Spanish |
| --- | --- |
| GERD / Acid Reflux | ERGE / Reflujo ácido |
| Ulcers | Úlceras |
| Gallbladder / Liver Disease | Enfermedad de la vesícula o del hígado |
| Colon Polyps or Colon Cancer History | Antecedentes de pólipos o cáncer de colon |
| IBD / Crohn's / Colitis | EII / Crohn / Colitis |
| Diabetes | Diabetes |
| Heart Disease | Enfermedad cardíaca |
| Blood-Thinning Medications | Medicamentos anticoagulantes |

### Step 5: Acknowledgments, Review & Signature / Confirmaciones, revisión y firma

| # | English label | Spanish label | Type | Required | Rules and choices |
| --- | --- | --- | --- | --- | --- |
| 1 | HIPAA Notice of Privacy Practices | Aviso de prácticas de privacidad (HIPAA) | Checkbox | Yes | Must be checked |
| 2 | Financial & Cancellation Policy | Política financiera y de cancelación | Checkbox | Yes | Must be checked |
| 3 | Consent to Treat | Consentimiento para el tratamiento | Checkbox | Yes | Must be checked |
| 4 | Type your full name to sign | Escriba su nombre completo para firmar | Short text | Yes | — |
| 5 | Date signed | Fecha de la firma | Date | Yes | Not in the future |

## Building the forms in Hushmail

From Hushmail's [form builder guide](https://help.hushmail.com/article/335-building-a-basic-web-form),
checked December 27, 2026:

1. In Hushmail webmail, open **Form Builder**, then **Create form**. Start from an empty form or a
   Healthcare template.
2. Drag in each field in the order above, copy its label, and set **Required** to match. Add the
   conditions from a field's **Show advanced options**.
3. Add the clinic's approved legal text, name, phone numbers, and branding.
4. Confirm the recipient inbox and turn on the built-in spam protection.
5. Choose **Publish**, then copy the public web address from the top of the Form Builder.
6. Repeat for the other language and the other form. Each of the four has its own address.

Send the website maintainer only the four public `https://hushforms.com/...` addresses. No password
or inbox access is needed.

## Checking delivery with fictional data

Do this for each published address before the website links to it. Use an obviously fictional person,
such as "Test Patient", 813-555-0100, `test.patient@example.com`.

- [ ] Opens while signed out of Hushmail, on a computer and on a phone.
- [ ] Every required field refuses an empty answer, and conditional fields appear and disappear.
- [ ] Shows a confirmation after sending.
- [ ] Arrives in the approved inbox, complete and readable, including Spanish accents.
- [ ] The staff alert arrives and contains no patient information.
- [ ] The backup person can open the submission.
- [ ] Staff can follow it through to a callback using the agreed tracking method.
- [ ] The test submissions are deleted afterwards.

## Turning the links on

`externalForms` in `src/domains/practice/site.ts` holds the mode and the four addresses. With
`mode: "live"`, each verified address turns on by itself, and an address left `null` stays off. The
site links to a form and never embeds it. `src/app/preview/forms/` and `src/site/preview-forms/` are
deleted before the Production cutover.
