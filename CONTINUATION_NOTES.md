# Notas de Continuación — EduTrack

---

## Sesión Activa (30/11/2026) — Privacidad, Normativa Comunidad de Madrid y Blindaje Firebase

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
