# Resumen para Revisión en Casa — Convergencia RGPD / CAM (Encuestas e Históricos)

> **Fecha:** 18/12/2026  
> **Estado:** Todo implementado, probado y subido a GitHub (`main`), **pendiente de deploy** hasta tu visto bueno.

---

## Qué se ha implementado

### 1. Banner de primera visita + Política de privacidad y enlaces legales
- **Archivo:** `src/components/surveys/TeacherPrivacyModal.jsx`
- **Banner automático de primera visita** al entrar en Encuestas (Profesor y Jefatura), con acuse persistido en servidor (`privacyNoticeAckVersion`) y respaldo local.
- Botón permanente **`Política de privacidad y RGPD`** junto a las cabeceras de estadísticas (Profesor, Matriz, Resumen e Histórico) que abre el modal completo (Art. 13 RGPD) con enlaces oficiales clicables a:
  - **RGPD (DOUE / BOE)**
  - **LOPDGDD (BOE)**
  - **ENS RD 311/2022 (BOE)**
  - **AEPD**
  - **DPD Consejería de Educación de la Comunidad de Madrid** (`protecciondatos.educacion@madrid.org`)

### 2. Selector *"¿Con quién comparto esta información?"* en Profesor
- **Archivos:** `src/components/surveys/TeacherVisibilityCard.jsx`, `src/views/profesor/ProfessorSurveys.jsx`
- **4 niveles** con **privacidad por defecto (`Solo yo`)**:
  1. **Solo yo** *(por defecto, reversible)*
  2. **Con Jefatura de Departamento** *(reversible)*
  3. **Con Jefatura de Dpto. y Estudios** *(reversible)*
  4. **Anonimizar al cerrar (solo agregados)** *(irreversible; abre modal de confirmación explícita y opción para anonimizar también encuestas ya cerradas del curso actual)*
- Cada docente sigue viendo el **100 % de sus propios resultados, comentarios privados e histórico** (leído desde Cloud EducaMadrid cifrado vía `getMyHistoricalSurveys` con fallback transparente).

### 3. Matriz, Resumen, Histórico y Exportaciones despersonalizados
- **Archivos:** `src/views/management/DepartmentSurveys.jsx`, `src/components/surveys/SurveyHistoryPanel.jsx`, `src/utils/surveyHistoryUtils.js`, `src/utils/studentRosterUtils.js`, `src/utils/surveyReportHtml.js`
- **Matriz (`TAB 1`), Drilldown, Excel e Informe HTML imprimible:** se mantiene **100 % completa por módulo**, eliminando la fila/columna **`PROF`**, las siglas y los tooltips/títulos con nombres de profesorado.
- **Histórico → Departamento/Ciclos y Por Módulo:** 100 % completos, eliminando `profesorNombre` de tooltips y tarjetas de módulo.
- **Resumen (`TAB 2`) e Histórico → Por Profesor:** filtrados en servidor para mostrar **únicamente** docentes activos que hayan autorizado compartir con el rol consultante (docentes en `Solo yo` y ex-docentes quedan anonimizados en los agregados).
- Botón **`Custodiar en Cloud EducaMadrid`** en la cabecera de Histórico (con modal de confirmación) para cifrar (`AES-256-GCM`), verificar lectura/descifrado íntegro y opcionalmente vaciar `encuesta_historicos` en Firestore.

### 4. Backend y Reglas de Firestore
- **Archivos:** `functions/index.js`, `functions/cloudEducaStorage.js`, `src/services/surveyService.js`, `firestore.rules`
- **`encuesta_comentarios_privados`:** lectura **exclusiva** para `resource.data.profesorId == request.auth.uid` (bloqueado incluso para Jefatura y Superadmin).
- **`encuesta_privacidad_docente`:** denegación total cliente (`allow read, write: if false;`), gestionada solo en servidor.
- **Ámbito por centro y departamento:** permisos de responsables acotados por `iesId` y `departamento` en todas las colecciones `encuesta_*`.
- **6 nuevas Cloud Functions** en `europe-southwest1` + anonimización automática en cierres (`closeAndPurgeSurveyInstance`, `closeAndPurgeCampaign`, `autoPurgeExpiredSurveys`).

### 5. Documentación y Backup
- `docs/GUIA_RECUPERACION.md` actualizada con los nuevos elementos y regla permanente en `GEMINI.md`.
- `docs/PROPUESTA_REUNION_DEPARTAMENTO.md` lista para llevar a la próxima reunión de departamento.
- `docs/ARQUITECTURA_PRIVACIDAD_DOCENTE.md` con todo el análisis y diseño detallado.

---

## Verificaciones ya pasadas
- `firestore.rules`: compilación verificada (`--dry-run` OK).
- `npm --prefix functions test`: **15/15** tests pasando.
- `npx eslint`: **0 errores, 0 warnings**.
- `npm run build`: OK.

---

## Pasos pendientes cuando lo revises en casa (para hacer el deploy)
1. En casa: `git pull` y revisar en local si quieres (`npm run dev`).
2. Cuando des luz verde, desplegar **reglas, funciones y hosting**:
   ```powershell
   npx -y firebase-tools@latest deploy --only firestore:rules,functions,hosting --project edutrack-803e0
   ```
3. Tras el deploy, entrar en **Encuestas → Histórico** y pulsar **`Custodiar en Cloud EducaMadrid`** para mover el histórico nominal cifrado a Cloud EducaMadrid y (marcando la casilla) vaciar los registros nominales de `encuesta_historicos` en Firestore.
4. *(Antes de dar por cerrada la campaña de pruebas con alumnado)*: vaciar `TEMP_TEST_STUDENT_EMAILS` en `src/config/surveysConfig.js` y `functions/surveyCrypto.js`.
