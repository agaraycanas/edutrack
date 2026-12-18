# Privacidad, Normativa (Comunidad de Madrid / EducaMadrid) y Seguridad en EduTrack

> Registro de análisis y decisiones tomadas en la sesión del 30/11/2026 para continuar el diseño técnico-legal de EduTrack.

---

## 1. Contexto y Principios de Referencia (EducaMadrid)

EduTrack apoya la gestión docente en centros educativos públicos de la Comunidad de Madrid (actualmente `ies_rey_fernando`, departamento de Informática / FP).
La plataforma institucional **EducaMadrid** establece como principios:
- Entorno seguro, soberano y sostenible (hardware propio en la Comunidad de Madrid, Software Libre, energía 100% renovable).
- Sin huella digital ni generación de perfiles comerciales.
- Cumplimiento estricto de RGPD, LOPDGDD y Esquema Nacional de Seguridad (ENS).

---

## 2. Conclusiones Normativas (RGPD, LOPDGDD, AEPD, ENS y DPD Madrid)

1. **Responsable del Tratamiento y herramientas externas:**
   - El Responsable del Tratamiento de los datos del alumnado es siempre la **Consejería de Educación / el Centro**, nunca un docente a título particular.
   - Las *Instrucciones sobre Protección de Datos Personales para los Centros Educativos Públicos* de la **DPD de la Consejería de Educación** (`dpd.educa2.madrid.org`, correo `protecciondatos.educacion@madrid.org`) prohíben alojar datos identificativos de alumnos en nubes externas salvo que exista **convenio y contrato de encargo de tratamiento (Art. 28 RGPD)** validado por la Consejería.
   - Para aplicaciones externas sin convenio oficial, las instrucciones exigen **uso estrictamente anónimo** (sin nombres, apellidos ni correos de alumnos).
   - En FP Superior muchos alumnos son mayores de edad (y en Grado Medio >14 años, Art. 7 LOPDGDD), lo que reduce el agravante de menores, **pero no exime** del RGPD, deber de información (Art. 13) ni de las instrucciones de la Consejería.

2. **Qué hace y qué NO hace Google / Firebase con Firestore:**
   - **Entrenamiento de LLMs / IA:** Bajo los *Firebase Data Processing and Security Terms* y el *Google Cloud Data Processing Addendum (CDPA)*, Google actúa como *Encargado del Tratamiento* (*Data Processor*). Los datos en **Cloud Firestore** son *Customer Data* y **NO se usan para entrenar modelos LLM/IA ni publicidad** sin opt-in explícito.
   - **ENS y residencia en España:** Google Cloud / Firestore cuenta con certificación **ENS Nivel Alto (RD 311/2022)** y la base de datos de EduTrack ya está desplegada en **`europe-southwest1` (Madrid)** (`firebase.json`).
   - **Punto débil de Firebase Authentication:** Firebase Auth estándar procesa y almacena correos/credenciales en **servidores de EE. UU.** (amparado en EU-US Data Privacy Framework y SCCs, pero sujeto al US CLOUD Act). Por tanto, enviar Magic Links de alumnos mediante Firebase Auth implica transferir sus direcciones `@educa.madrid.org` fuera de la UE.
   - **Telemetría / Analytics:** `measurementId` figuraba en `src/config/firebase.js` (aunque `getAnalytics()` no se inicializaba). Se elimina del código y debe verificarse que Google Analytics / Data Sharing estén desactivados en Firebase Console.

3. **Auditoría de datos de alumnos presentes actualmente en el código:**
   - `ies_grupos_alumnos` y `ies_imparticion_alumnos` (`src/views/profesor/StudentsRoster.jsx`): guardan en claro `nombre`, `apellidos`, `email` (`@educa.madrid.org`) importados desde Moodle.
   - `StudentSurveys.jsx`: autentica alumnos con Firebase Auth (Magic Link) y disocia bien las respuestas (`encuesta_respuestas`, `encuesta_comentarios_privados`).
   - `surveyMetrics.js` (`hashStudentEmail`): usa `SHA-256` con sal fija y pública en frontend (`edutrack_encuesta_v1:`). Según criterio de la AEPD, esto es **seudonimización** (Art. 4.5 RGPD), no anonimización irreversible, porque los correos `@educa.madrid.org` son enumerables.

---

## 3. Medidas Inmediatas YA Aplicadas (30/11/2026)

1. **Blindaje RBAC de `firestore.rules`:**
   - Sustituida la regla abierta `allow read, write: if request.auth != null;` (que permitía a cualquier alumno autenticado leer/escribir toda la BD).
   - Validación real de roles activos en `usuarios/{uid}.roles` (`profesor`, `jefe_departamento`, `jefe_estudios`, `superadmin`).
   - Bloqueo de auto-escalado de privilegios en `usuarios/{uid}` (nadie puede editar su propio array `roles` ni su `email`).
   - Todas las colecciones docentes y de gestión son estrictamente `isStaff()` / `isManager()` / `isAdmin()` / `isSuperAdmin()`.
   - En `ies_grupos_alumnos`, un alumno solo puede leer su propio registro (filtrado por su correo verificado) y nunca escribir.
   - En `ies_imparticion_alumnos`, un alumno solo puede listar donde figure en `extraEmails` y consultar (`get`) documentos de módulos de su grupo.
   - En `encuesta_respuestas` y `encuesta_comentarios_privados`, los alumnos solo tienen `create` sobre instancias abiertas (nunca `read`, `update` ni `delete`); las lecturas quedan limitadas al profesor evaluado o responsables (`isManager()`).
   - En `encuesta_instancias`, el alumno solo puede incrementar `respuestasCount` en `+1` en instancias abiertas.
   - Cola `mail` restringida a `create: if isManager()`.
   - Denegación por defecto (`match /{document=**} { allow read, write: if false; }`).

2. **Blindaje de `storage.rules`:**
   - Eliminada la lectura pública (`allow read: if true`) y la escritura abierta a cualquier autenticado en `/{allPaths=**}`.
   - Acceso a `profiles/{userId}` restringido a usuarios con perfil en `usuarios/{uid}`, solo escritura del propietario, máximo 5 MB y `contentType` `image/*`.
   - Denegación por defecto para el resto del bucket.

3. **Limpieza de `src/config/firebase.js`:**
   - Eliminado `measurementId` (Google Analytics) de `firebaseConfig`.

---

## 4. Acciones Pendientes en Firebase Console (Manuales)

- [ ] Desactivar **Google Analytics** y opciones de *"Compartir datos / mejorar productos"* o funciones de IA en Firebase Console (`edutrack-803e0`).
- [ ] Revisar y aceptar el **Cloud Data Processing Addendum (CDPA)** en Google Cloud Console.
- [ ] Eliminar `'alberto.garay.canas@gmail.com'` de `TEMP_TEST_STUDENT_EMAILS` en `src/config/surveysConfig.js` antes de pasar a producción.

---

## 5. Hoja de Ruta y Opciones Arquitectónicas para Continuar Mañana

Elegir enfoque según hasta dónde quiera crecer EduTrack con datos de alumnado:

### Opción Nivel 1 — **Encuestas 100% anónimas sin PII de alumnos en Firebase (Recomendada a corto plazo)**
- **Objetivo:** Cero datos personales de alumnos en Firestore y cero cuentas de alumnos en Firebase Auth (cumplimiento total de *"uso estrictamente anónimo"* según DPD Madrid).
- **Diseño:**
  - Sustituir el censo nominal en Firestore por el mero conteo (`numAlumnos`) por grupo/impartición.
  - Generar códigos/tokens aleatorios de un solo uso por grupo/campaña (o en local desde el Excel de Moodle sin subir nombres/correos) y repartirlos mediante **Aula Virtual / Correo de EducaMadrid** o en el aula.
  - Guardar en Firestore únicamente los **hashes de los tokens aleatorios** (sin vínculo alguno con personas).
  - El alumno entra en `/encuestas`, introduce su código y envía la encuesta sin pasar por Firebase Auth.

### Opción Nivel 2 — **Si se necesitan datos nominales de alumnos en Firebase (seguimiento, tutorías, FCT...)**
- **Cifrado cliente Zero-Knowledge (`Web Crypto AES-GCM`)** para `nombre`, `apellidos`, `email` y notas con clave del departamento que nunca se guarda en Firebase (mitiga brechas, aunque para la AEPD siguen siendo datos personales).
- **Purga automática** al finalizar cada curso académico (Art. 5.1.e RGPD).
- **Trámite oficial obligatorio:** visto bueno de Dirección del IES y consulta formal a la DPD de la Consejería (`protecciondatos.educacion@madrid.org`).

### Opción Nivel 3 — **Soberanía tecnológica total (alineada al 100% con EducaMadrid)**
- Migrar backend a solución **Software Libre autohospedada** en servidor propio del IES (intranet/VPN) o infraestructura autorizada consultada con el CAU de EducaMadrid:
  - Alternativas ligeras: **PocketBase** (binario único SQLite + Auth + tiempo real similar a Firebase) o **Supabase self-hosted / PostgreSQL + API propia** en Docker/Linux (MAX).

---

## 6. Análisis de Alternativas Provisionales Sin Reparto Individual (Sesión 01/12/2026)

Mientras se gestiona el alojamiento propio en EducaMadrid / servidor del IES, se analizaron alternativas para evitar repartir tokens individuales por Moodle:

### Ideas analizadas y sus limitaciones
1. **`hash(correo)` o `hash(usuario_educamadrid) + hash(password)` en Firestore (descartado como "anónimo"):**
   - Resuelve sacar Firebase Auth de EE. UU. y (con contraseña) la suplantación, **pero** para la AEPD un hash determinista sobre un universo pequeño y enumerable (`@educa.madrid.org` de un grupo) sigue siendo **seudonimización** (dato personal, Art. 4.5 RGPD), no anonimización.
   - Además, no se puede pedir la contraseña oficial de EducaMadrid; y una contraseña propia de EduTrack vuelve al problema de cómo entregarla o evitar que un compañero secuestre el registro inicial.
2. **Solicitud anónima con aprobación del profesor en Home:**
   - Si es anónima, el profesor no sabe quién la pide (aprueba a ciegas) y obliga al alumno a entrar dos veces. Solo tendría sentido como botón de *"Pedir reapertura"* para rezagados.
3. **Compromiso de las 3 opciones 100 % anónimas (0 PII en Firestore):**
   - **A. Un QR/código compartido por grupo (24 h o varios días):** 100 % legal (DPD) y asíncrono sin reparto individual, con tope `numAlumnos` y bloqueo `localStorage`, pero **no impide duplicados intencionados** (modo incógnito / otro dispositivo).
   - **B. Códigos aleatorios de 1 solo uso (hoja recortable en aula o Moodle):** 100 % legal e impide duplicados, pero requiere reparto individual.
   - **C. Dispensador presencial en clase (QR + PIN de 2–5 min con tope = asistentes):** 100 % legal, sin reparto y control casi total de duplicados, pero requiere coincidir 2–5 min en el aula.

### Propuesta Provisional Seleccionada para Estudiar: **QR en Aula Virtual + PIN Efímero por Correo + Purga Total al Cerrar**
Flujo diseñado en la sesión del 01/12/2026:
1. **Apertura (Profesor o Jefe de Dpto.):** se abre la encuesta y se genera **1 único QR/enlace** (con código de campaña y una **`salDeCampaña` aleatoria**) para publicar en un post del Aula Virtual (un solo enlace para todo el grupo, 100 % asíncrono).
2. **Solicitud de PIN:** el alumno accede, introduce su `@educa.madrid.org` y una **Cloud Function en `europe-southwest1` (Madrid)** procesa el correo **solo en memoria** (sin escribirlo jamás en Firestore, ni en la colección `mail`, ni en `console.log`), envía un PIN de un solo uso por SMTP y guarda en Firestore únicamente `{ emailHash: HMAC-SHA256(salDeCampaña, email), pinHash, expiresAt }`.
3. **Envío anónimo:** el alumno introduce el PIN y envía la encuesta; la función valida el PIN, guarda la respuesta **sin vínculo alguno**, borra el PIN temporal y marca `emailHash` como quemado (evita duplicados y suplantación sin censo ni Firebase Auth).
4. **Cierre y purga irreversible:** puede cerrar la encuesta **el propio profesor** (tan rápido o lento como quiera), **el jefe de departamento** (puede cerrar cualquier encuesta abierta en cualquier momento) o un **cierre automático de seguridad** (p. ej. a los 7 días). Al cerrar, **se eliminan todos los `emailHash` quemados, los PINs temporales y la `salDeCampaña`**, dejando únicamente respuestas 100 % anónimas.

#### Ajustes y verificaciones necesarias para esta vía
- **No usar la colección `mail` de Firestore** para enviar el PIN (porque persistiría el correo en claro); enviar directamente desde Cloud Function en Madrid por SMTP.
- **Control de grupo sin censo:** combinar el código de campaña del QR (publicado dentro del curso de Moodle) + validación `@educa.madrid.org` + tope `maxRespuestas = numAlumnos`.
- **Matiz normativo honesto:** aunque la minimización es máxima (sin censo, sin Firebase Auth en EE. UU., sin nombres y purga al cerrar), sigue existiendo un tratamiento efímero del correo en tránsito en Google Cloud (Madrid). Mitigación: aviso Art. 13 RGPD en la pantalla del alumno y carácter estrictamente provisional mientras se migra al servidor del IES / EducaMadrid.
- **Próximo paso técnico inmediato:** verificar si el proyecto Firebase (`edutrack-803e0`) tiene activo **plan Blaze / Cloud Functions** y comprobar qué **servidor SMTP** se está usando (y si el SMTP de EducaMadrid acepta envíos desde Google Cloud sin bloqueo/rate-limit).

---

## 7. Evolución Tras Bloqueo SMTP/2FA: Lista Blanca Temporal de Hashes (Sesión 02/12/2026 — Taller DAW2)

Al confirmarse que `smtp01.educa.madrid.org` exige 2FA (FreeOTP, sin contraseñas de aplicación) desde fuera de la red de EducaMadrid (impidiendo enviar PINs desde Google Cloud), se diseñó la siguiente arquitectura puente provisional sin censo permanente ni Firebase Auth de alumnos:

1. **Carga efímera + Lista blanca de hashes en Cloud Function (`europe-southwest1`, Madrid):**
   - Al abrir la encuesta, el profesor introduce los correos del módulo (p. ej. desde Moodle). La Cloud Function los procesa **solo en memoria** (sin guardarlos ni loguearlos), genera una `salDeCampaña` aleatoria (nunca expuesta al cliente) + un `idGrupoCampaña`, y almacena únicamente `{ hash: HMAC-SHA256(salDeCampaña, email + ":" + idGrupoCampaña), quemado: false }`.
2. **Validación y voto anónimo:**
   - El alumno entra por el QR del módulo y escribe su `@educa.madrid.org`. La Cloud Function valida pertenencia (el hash debe existir en la lista blanca → impide correos inventados) y unicidad (`quemado == false`), guarda la respuesta totalmente disociada y marca `quemado: true`.
3. **Controles operativos del profesor:**
   - **Rehabilitar:** permite desmarcar un hash concreto (`quemado: false`) a partir del correo si hubo error o suplantación por un compañero.
   - **Rehacer encuesta:** borra todas las respuestas y hashes de esa instancia y republica con nueva `salDeCampaña` e `idGrupoCampaña`.
4. **Cierre y purga irreversible:**
   - Al cerrar la encuesta (profesor, jefe de departamento o cierre automático), se eliminan todos los hashes y la `salDeCampaña`.
5. **Balance normativo:**
   - Ningún correo en claro en Firestore; ni un volcado completo de BD expone datos identificativos; un ataque interno con lista previa + sal solo revelaría si alguien votó (nunca qué votó) mientras la encuesta esté abierta.
   - Mientras la encuesta está abierta constituye **seudonimización temporal** (pasa a **100 % anónimo** al purgarse). Requiere mantener `salDeCampaña` solo en servidor, eliminar `ies_grupos_alumnos` / `ies_imparticion_alumnos` y Firebase Auth de alumnos, y mostrar aviso breve de transparencia (Art. 13 RGPD) en la vista del alumno.

---

## 8. Censo Anual Hasheado y Cifrado en Cloud EducaMadrid vía WebDAV (Sesión 10/12/2026 — Casa)

Para permitir cargar el alumnado una sola vez por curso (Jefe de Departamento por grupo + herencia viva y ajustes por impartición para cada profesor) **sin persistir un censo anual en Firestore**, se ha evaluado y verificado técnicamente el almacenamiento en **Cloud EducaMadrid** (`cloud.educa.madrid.org`, Nextcloud oficial de la Consejería de Educación):

1. **Verificación técnica confirmada (10/12/2026):**
   - Una carpeta dedicada en Cloud EducaMadrid compartida mediante **Enlace público** con **contraseña fuerte**, **permiso de edición** y **sin fecha de caducidad obligatoria** expone WebDAV completo (`https://cloud.educa.madrid.org/public.php/webdav/`):
     - **Inmune al 2FA** de EducaMadrid y **sin usar credenciales personales** (principio de mínimo privilegio: acceso restringido exclusivamente a esa carpeta).
     - Bloquea con `401 Unauthorized` cualquier acceso sin clave o con clave incorrecta.
     - Soporta `PROPFIND` (`207`), `GET` (`200`), `MKCOL` (`201`), `PUT` (`201`/`204`), `DELETE` (`204`) y control de concurrencia optimista nativo (`ETag` + `If-Match` → `412 Precondition Failed`).
2. **Arquitectura de doble capa de privacidad (0 censo anual en Firestore):**
   - **En Cloud EducaMadrid (infraestructura oficial CAM):** residen únicamente los archivos del censo anual por grupo/impartición, almacenados con **hashes `HMAC-SHA256(sal_grupo + pepper, email)`** (nunca correos ni nombres en claro) y **cifrados en reposo con `AES-256-GCM`**. Incluso ante una fuga hipotética del enlace público y su contraseña, no se expondría ningún dato personal legible.
   - **En Firebase Secret Manager:** residen el token del enlace, la contraseña del enlace, la `pepper` y la clave `AES-256-GCM` (nunca en código fuente, Git ni Firestore).
   - **En Firestore (`europe-southwest1`, Madrid):** **0 persistencia anual de alumnado**. Solo se generan los hashes efímeros de votación `H_voto = HMAC-SHA256(sal_instancia, H_grupo)` al abrir una encuesta (únicos por impartición + campaña), destruyéndose `sal_instancia` y todos los `H_voto` al cerrarla o expirar.
3. **Requisitos obligatorios de cumplimiento CAM para esta arquitectura:**
   - Sustituir por completo la vista legacy `StudentsRoster.jsx` y eliminar las colecciones en claro `ies_grupos_alumnos` / `ies_imparticion_alumnos`.
   - Aplicar **purga anual automática** del censo al cierre de cada curso académico (Art. 5.1.e RGPD).
   - Actualizar el aviso de transparencia (`PrivacyCryptoModal.jsx`, Art. 13 RGPD) diferenciando claramente la conservación anual seudonimizada en Cloud EducaMadrid frente a la purga inmediata de los hashes de participación al cerrar cada encuesta.
   - Comprobar conectividad saliente desde Cloud Functions (`europe-southwest1`, Madrid) hacia `cloud.educa.madrid.org` antes de desplegar en producción.
   - Mantener la capa de almacenamiento desacoplada para eliminar también el tránsito en RAM por Google Cloud cuando se migre al servidor propio del IES.

---

## 9. Protección de Datos de Desempeño Docente y Visibilidad Granular (Sesión 18/12/2026)

El cumplimiento RGPD / LOPDGDD / ENS / DPD Comunidad de Madrid aplica igualmente a los **datos de valoración de desempeño docente** (evaluación laboral de riesgo elevado, Art. 35.3 RGPD) y especialmente al histórico 2015–2026 con ex-docentes.

El diseño completo, los 4 niveles de visibilidad elegibles por el docente, el escudo informativo (Art. 13 RGPD), la custodia offline de secretos de Cloud EducaMadrid y la propuesta para acta de departamento se documentan en:
- [`docs/ARQUITECTURA_PRIVACIDAD_DOCENTE.md`](./ARQUITECTURA_PRIVACIDAD_DOCENTE.md) — Análisis técnico-jurídico, arquitectura en 3 capas (Cloud EducaMadrid `AES-256-GCM` vs. agregados anónimos en Firestore), selector de visibilidad (`Solo yo` / `Jefatura de Dpto.` / `Jefatura de Estudios` / `Anonimizar al cerrar`), custodia de claves de Secret Manager y plan de implementación.
- [`docs/PROPUESTA_REUNION_DEPARTAMENTO.md`](./PROPUESTA_REUNION_DEPARTAMENTO.md) — Documento listo para presentar y aprobar en acta en la próxima reunión de departamento.
