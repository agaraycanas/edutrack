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
