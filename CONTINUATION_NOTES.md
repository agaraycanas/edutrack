# Notas de Continuación — EduTrack

---

## Sesión Activa (30/11/2026 — Mañana en el trabajo) — Fotos Storage, Directrices permanentes y Alternativas a Firestore en EducaMadrid

### Qué se ha hecho y desplegado hoy
1. **Reglas permanentes en `GEMINI.md`**:
   - Añadido requisito obligatorio de cumplimiento normativo de la **Comunidad de Madrid** (RGPD/LOPDGDD/AEPD/ENS/DPD EducaMadrid) en todo desarrollo futuro y desacoplamiento pensando en la próxima migración desde Firestore hacia EducaMadrid / servidor propio.
2. **Arreglo de fotos de perfil sin debilitar `storage.rules`** (commit `526faf4`, desplegado en Hosting y Storage):
   - Detectado que `firestore.exists(...)` en `storage.rules` devolvía `403 (storage/unauthorized)` por falta de enlace IAM cross-service. Sustituido por `isAllowedUser()` (sesión autenticada `@educa.madrid.org`, sin lectura pública, máx. 5 MB, solo imágenes, escritura solo del propio `uid`, denegación por defecto).
   - Creado `src/utils/storagePhotoUtils.js` con descarga autenticada (`getBlob` → `blob:` local en caché).
   - Sustituido `ui-avatars.com` / `via.placeholder.com` por avatar SVG local (`buildLocalInitialsAvatarDataUrl` en `src/utils/nameUtils.js`) para no enviar nombres a terceros.
   - Sincronización inmediata en Firestore al subir/editar foto desde `ProfileModal.jsx` y autorreparación en `DashboardLayout.jsx`, `Users.jsx` y `OrlaModal.jsx`.
3. **Comprobación real del ecosistema EducaMadrid**:
   - Verificado en `educa2.madrid.org/educamadrid/` que ya **no** aparece ningún servicio abierto de *Páginas Dinámicas* (PHP+MySQL) en `+ Servicios complementarios...` (solo Portal CAU, Ayuda, Comparti2, Generador de Boletines), y que *Webs y usuarios* es un **Liferay cerrado**.
   - **Conclusión para sustituir Firestore:**
     - **Vía A (Infraestructura del centro):** Consultar al TIC / Dirección si el IES puede pedir vía Portal CAU un espacio para apps o desplegar EduTrack en un **servidor/VM propio del IES / Depto. de Informática** (Docker + **PocketBase** o **PostgreSQL + API**).
     - **Vía B (Inmediata, sin esperar al TIC):** Implementar **Nivel 1** (encuestas 100 % anónimas con códigos aleatorios de un solo uso repartidos por Moodle/Correo EducaMadrid, eliminando censos nominales y Firebase Auth de alumnos) + crear capa de servicios (`src/services/`) para desacoplar las vistas React de Firebase antes de migrar.

---

## Sesión Anterior (30/11/2026 — Casa) — Privacidad, Normativa Comunidad de Madrid y Blindaje Firebase

### Qué se ha hecho hoy
1. **Investigación normativa y auditoría de EduTrack** (documentada al detalle en `docs/PRIVACIDAD_Y_NORMATIVA.md`):
   - Normativa RGPD, LOPDGDD, AEPD, ENS (RD 311/2022) e instrucciones de la DPD de la Consejería de Educación de la Comunidad de Madrid (`protecciondatos.educacion@madrid.org`).
   - Verificación contractual de Google Cloud / Firebase: Firestore (en `europe-southwest1`, Madrid, ENS Nivel Alto) **no** alimenta LLMs de Google bajo CDPA, pero **Firebase Auth** procesa correos en EE. UU. y almacenar censos nominales de alumnos sin convenio de la Consejería vulnera las directrices de EducaMadrid.
2. **Medidas inmediatas aplicadas y desplegadas**:
   - `firestore.rules`: sustituido `allow read, write: if request.auth != null;` por reglas RBAC estrictas (roles activos en `usuarios/{uid}`, bloqueo de auto-escalado, aislamiento del censo de alumnos y privacidad total de `encuesta_respuestas` / `encuesta_comentarios_privados`, denegación por defecto).
   - `storage.rules`: eliminada la lectura pública y la escritura abierta; `profiles/{userId}` restringido a personal en `usuarios/{uid}` (imagen máx. 5 MB), resto denegado.
   - `src/config/firebase.js`: eliminado `measurementId` de Google Analytics.
3. **Memoria portable entre equipos**:
   - Creado `GEMINI.md` en la raíz del repositorio para que Antigravity cargue automáticamente las reglas y enlace con esta documentación desde cualquier ubicación tras hacer `git pull`.

### Qué retomar mañana
1. **Elegir e implementar la estrategia de datos de alumnado** (detallada en `docs/PRIVACIDAD_Y_NORMATIVA.md`):
   - **Opción recomendada (Nivel 1 — Encuestas 100% anónimas):** sustituir `ies_grupos_alumnos` / `ies_imparticion_alumnos` y el Magic Link de Firebase Auth para alumnos por **tokens/códigos anónimos de un solo uso** generados en local y repartidos por EducaMadrid/Moodle (cero PII de alumnos en Firebase).
   - **Opción alternativa (Nivel 2):** cifrado E2EE en cliente (`Web Crypto AES-GCM`) + consulta formal a Dirección y DPD (`protecciondatos.educacion@madrid.org`).
   - **Opción soberanía total (Nivel 3):** valorar autohospedaje libre en servidor interno del IES (PocketBase / PostgreSQL).
2. **Pendientes manuales en Firebase Console:** desactivar Analytics/Data Sharing, aceptar CDPA en Google Cloud Console y retirar cuenta de pruebas de `TEMP_TEST_STUDENT_EMAILS` (`src/config/surveysConfig.js`) antes de producción.

---

## Histórico Anterior — Normalización de Datos (Chema)

### Estado
- **Objetivo**: Normalizar los datos del profesor Chema y asegurar la uniformidad en toda la base de datos (especialmente horas reales y formatos de fecha).
- **Progreso**: ~35% (Plan de normalización definido, scripts de migración base creados).
- **Nota**: `scripts/serviceAccountKey.json` ya existe en local (ignorado en `.gitignore`), pendiente verificar y ejecutar si sigue siendo necesario:
  1. Ejecutar `node scripts/migrate_chema.cjs` (o script de normalización vigente).
  2. Asegurar formato ISO `"YYYY-MM-DD"` en todas las fechas (`fechaInicio`, `fechaFin`).
  3. Verificar horas reales en la UI.
