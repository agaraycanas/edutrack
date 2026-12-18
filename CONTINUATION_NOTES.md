# Notas de Continuación — EduTrack

---

## Sesión Activa (18/12/2026) — Convergencia RGPD/CAM en Encuestas e Históricos + Guía de Recuperación (Pendiente de Deploy tras revisión)

### Qué se ha hecho hoy
1. **Selector `DPTO` en la gráfica histórica ([SurveyHistoryPanel.jsx](file:///d:/Users/agaray/Desktop/edutrack/src/components/surveys/SurveyHistoryPanel.jsx), [DepartmentSurveys.jsx](file:///d:/Users/agaray/Desktop/edutrack/src/views/management/DepartmentSurveys.jsx)):**
   - Añadido botón diferenciado **`DPTO`** a la izquierda de `DAM`, `DAW`, `SMR` e `IFC` (con separador visual) y tooltip `Departamento de <nombre_departamento>` para mostrar/ocultar la curva de evolución global del departamento.
2. **Documentación normativa, propuesta de departamento y Guía de Recuperación:**
   - Creado [docs/ARQUITECTURA_PRIVACIDAD_DOCENTE.md](file:///d:/Users/agaray/Desktop/edutrack/docs/ARQUITECTURA_PRIVACIDAD_DOCENTE.md) (diseño en 3 capas, comparativa Antes vs. Después y custodia de claves).
   - Creado [docs/PROPUESTA_REUNION_DEPARTAMENTO.md](file:///d:/Users/agaray/Desktop/edutrack/docs/PROPUESTA_REUNION_DEPARTAMENTO.md) listo para llevar y aprobar en acta en la próxima reunión de departamento.
   - Creada [docs/GUIA_RECUPERACION.md](file:///d:/Users/agaray/Desktop/edutrack/docs/GUIA_RECUPERACION.md) y añadida regla permanente en [GEMINI.md](file:///d:/Users/agaray/Desktop/edutrack/GEMINI.md) para mantenerla siempre al día.
   - Realizado backup completo offline del proyecto (Cloud EducaMadrid, 4 secretos cifrados en AES-256, `auth-users.json`, exportación de Firestore en bucket `edutrack-803e0-backups-madrid`).
3. **Implementación completa de convergencia normativa en estadísticas e históricos (verificado con 15/15 tests, 0 errores ESLint, build OK y `--dry-run` de reglas OK):**
   - **Reglas Firestore ([firestore.rules](file:///d:/Users/agaray/Desktop/edutrack/firestore.rules)):**
     - `encuesta_comentarios_privados`: lectura **exclusiva** del propio profesor evaluado (`profesorId == request.auth.uid`, retirado `|| isManager()`).
     - `encuesta_privacidad_docente`: denegación total cliente (`allow read, write: if false;`, solo Cloud Functions).
     - Permisos de responsables (`jefe_departamento` / `jefe_estudios`) acotados por `iesId` y `departamento` en todas las colecciones `encuesta_*`.
   - **Backend ([functions/index.js](file:///d:/Users/agaray/Desktop/edutrack/functions/index.js), [functions/cloudEducaStorage.js](file:///d:/Users/agaray/Desktop/edutrack/functions/cloudEducaStorage.js), [src/services/surveyService.js](file:///d:/Users/agaray/Desktop/edutrack/src/services/surveyService.js)):**
     - 6 nuevas Cloud Functions en `europe-southwest1`: `getMySurveyPrivacySettings`, `updateMySurveyPrivacySettings`, `getDepartmentTeacherVisibilityMap`, `getMyHistoricalSurveys`, `getDepartmentHistoricalSurveys` y `migrateHistoricalSurveysToCloudEduca`.
     - Privacidad por defecto (`private` = *"Solo yo"*), soporte de 4 niveles (`anon_close`, `private`, `dept`, `studies`), anonimización automática al cierre de instancia/campaña/auto-purga para docentes en `anon_close`, y custodia cifrada (`AES-256-GCM`) del histórico nominal en Cloud EducaMadrid (`historico_docentes/<iesId>/<dept>.enc.json`).
   - **Frontend ([TeacherPrivacyModal.jsx](file:///d:/Users/agaray/Desktop/edutrack/src/components/surveys/TeacherPrivacyModal.jsx), [TeacherVisibilityCard.jsx](file:///d:/Users/agaray/Desktop/edutrack/src/components/surveys/TeacherVisibilityCard.jsx), [ProfessorSurveys.jsx](file:///d:/Users/agaray/Desktop/edutrack/src/views/profesor/ProfessorSurveys.jsx), [DepartmentSurveys.jsx](file:///d:/Users/agaray/Desktop/edutrack/src/views/management/DepartmentSurveys.jsx), [SurveyHistoryPanel.jsx](file:///d:/Users/agaray/Desktop/edutrack/src/components/surveys/SurveyHistoryPanel.jsx), [surveyHistoryUtils.js](file:///d:/Users/agaray/Desktop/edutrack/src/utils/surveyHistoryUtils.js), [studentRosterUtils.js](file:///d:/Users/agaray/Desktop/edutrack/src/utils/studentRosterUtils.js), [surveyReportHtml.js](file:///d:/Users/agaray/Desktop/edutrack/src/utils/surveyReportHtml.js)):**
     - Banner de primera visita en Encuestas (profesor y jefatura) + botón permanente **"Política de privacidad y RGPD"** con modal informativo completo y enlaces oficiales (RGPD, LOPDGDD, ENS RD 311/2022, AEPD y DPD Consejería de Educación CAM).
     - Selector **"¿Con quién comparto esta información?"** en la vista del Profesor (4 opciones + modal de confirmación explícita para `anon_close`).
     - **Matriz completa sin fila `PROF` (sin iniciales ni nombres)** en pantalla, drilldown, exportación Excel e informe HTML imprimible.
     - **Histórico → Por Módulo** 100 % despersonalizado (sin `profesorNombre` en tooltips ni tarjetas); **Resumen e Histórico → Por Profesor** filtrados en servidor solo a docentes activos que hayan habilitado la compartición (ex-docentes anonimizados en agregados).
     - Botón **"Custodiar en Cloud EducaMadrid"** en la cabecera de Histórico para migrar y (opcionalmente) purgar `encuesta_historicos` en Firestore tras verificar lectura/descifrado.

### Próximo paso inmediato al retomar
0. **Lectura rápida para retomar en casa:** [docs/RESUMEN_REVISION_PRIVACIDAD.md](file:///d:/Users/agaray/Desktop/edutrack/docs/RESUMEN_REVISION_PRIVACIDAD.md).
1. **Revisar los cambios en local** (`npm run dev`) y, cuando el usuario dé luz verde, **desplegar todo**:
   `npx -y firebase-tools@latest deploy --only firestore:rules,functions,hosting --project edutrack-803e0`
2. **Tras el deploy:** entrar en **Encuestas → Histórico** y pulsar **"Custodiar en Cloud EducaMadrid"** para mover el histórico nominal cifrado a Cloud EducaMadrid (con verificación íntegra) y dejar 0 datos nominales históricos en Firestore.
3. Presentar [docs/PROPUESTA_REUNION_DEPARTAMENTO.md](file:///d:/Users/agaray/Desktop/edutrack/docs/PROPUESTA_REUNION_DEPARTAMENTO.md) en la próxima reunión de departamento.
4. Recordar vaciar `TEMP_TEST_STUDENT_EMAILS` antes de cerrar pruebas con alumnado real.

---

## Sesión Anterior (16/12/2026) — Portal Unificado por Grupo (Opción B) y Apertura Automática al Publicar

### Qué se ha implementado, verificado y desplegado hoy
1. **Enlace/QR único por grupo con las 3 salvaguardas de privacidad (Opción B, manteniendo también el QR individual por módulo):**
   - Backend ([functions/index.js](file:///d:/Users/agaray/Desktop/edutrack/functions/index.js), [functions/surveyCrypto.js](file:///d:/Users/agaray/Desktop/edutrack/functions/surveyCrypto.js)):
     - `getOrCreateGroupSurveyLink`: genera/reutiliza código temporal por `(campanaId, grupoId)` (`G-XXXX-XXXX`) en `encuesta_grupo_accesos` (accesible para cualquier profesor que imparta en ese grupo o Jefatura/Dirección; se purga automáticamente al cerrar/eliminar convocatoria o al cerrarse el último módulo activo del grupo).
     - `getPublicGroupInfo` y `getGroupPendingSurveys`: comprueba el correo en memoria con `HMAC-SHA256` estrictamente dentro de ese grupo y devuelve **solo** las encuestas pendientes (sin revelar completadas ni distinguir no-matriculado de ya-votado).
     - **Rate limiting sin IP en claro** en `encuesta_rate_limits` (`HMAC-SHA256(pepper, scope + ip)` con purga diaria automática): margen amplio para NAT de aula (45/min) + límite estricto ante intentos vacíos/inválidos (10 fallos / 2 min en correos y 12 / 5 min en códigos).
   - Reglas Firestore ([firestore.rules](file:///d:/Users/agaray/Desktop/edutrack/firestore.rules)): `encuesta_grupo_accesos` y `encuesta_rate_limits` con `allow read, write: if false;`.
   - Portal de alumnado ([src/router/GlobalRouter.jsx](file:///d:/Users/agaray/Desktop/edutrack/src/router/GlobalRouter.jsx), [src/views/student/StudentSurveys.jsx](file:///d:/Users/agaray/Desktop/edutrack/src/views/student/StudentSurveys.jsx)): nueva ruta `/encuestas/g/:groupCode` (y entrada de códigos `G-XXXX-XXXX` en `/encuestas`) con menú de encuestas pendientes encadenadas, mensaje neutro cuando no hay pendientes y borrado automático del correo en RAM al finalizar o pulsar *Salir*.
   - Vistas docentes ([src/components/surveys/GroupSurveyShareModal.jsx](file:///d:/Users/agaray/Desktop/edutrack/src/components/surveys/GroupSurveyShareModal.jsx), [src/views/profesor/ProfessorSurveys.jsx](file:///d:/Users/agaray/Desktop/edutrack/src/views/profesor/ProfessorSurveys.jsx), [src/views/management/DepartmentSurveys.jsx](file:///d:/Users/agaray/Desktop/edutrack/src/views/management/DepartmentSurveys.jsx)): barra de botones **`Enlace QR · <Grupo>`** en Profesor y en Convocatorias de Jefatura, manteniendo intacto el QR/enlace individual por módulo.
2. **Apertura automática al publicar (eliminación práctica del estado `Pendiente`):**
   - Nueva Cloud Function `openCampaignInstancesFromRoster`: abre en lote todas las encuestas pendientes de una convocatoria leyendo el censo anual en Cloud EducaMadrid (lectura deduplicada por grupo con concurrencia controlada). No toca instancias ya abiertas ni votos existentes.
   - En `DepartmentSurveys.jsx`: al publicar una nueva convocatoria (o añadir módulos nuevos a una abierta) se abren automáticamente con el plazo de auto-cierre elegido (`7`, `14`, `21` o `30` días); botón **`Abrir N sin abrir`** para abrir en 1 clic módulos pendientes heredados (p. ej. los 35 de `1ª Evaluación`); botón directo **`Cerrar`** en cada módulo abierto para que Jefatura cierre rezagados.
3. **Verificación:** `npm --prefix functions test` (**14/14** pasando), `npx eslint` (**0 errores, 0 warnings**), `npm run build` correcto y despliegue en producción (`firestore:rules`, `functions` y `hosting`).

### Próximo paso inmediato al retomar
1. Probar en vivo en `https://edutrack-803e0.web.app`:
   - Pulsar **`Abrir 35 sin abrir`** en `1ª Evaluación` (verificando que las 21 ya abiertas y sus votos quedan intactos).
   - Probar **`Enlace QR · <Grupo>`** tanto desde Profesor como desde Jefatura y completar una encuesta desde `/encuestas/g/G-XXXX-XXXX`.
2. Antes de dar por cerrada la campaña de pruebas: vaciar `TEMP_TEST_STUDENT_EMAILS` en `src/config/surveysConfig.js` y `functions/surveyCrypto.js`.

---

## Sesión Anterior (13/12/2026 — Casa) — Pruebas Móvil/PC de Encuestas, Métricas `0/N + %` y Palabra de Paso de Departamento

### Qué se ha implementado, probado y desplegado hoy
1. **Scroll y responsive móvil en encuestas y acceso ([StudentSurveys.jsx](file:///d:/curro/web/edutrack/src/views/student/StudentSurveys.jsx), [index.css](file:///d:/curro/web/edutrack/src/styles/index.css), [Login.jsx](file:///d:/curro/web/edutrack/src/views/auth/Login.jsx), [Register.jsx](file:///d:/curro/web/edutrack/src/views/auth/Register.jsx)):**
   - Corregido el bloqueo de scroll en Chrome Android añadiendo `.app-container { flex: 1; min-height: 0; height: 100%; display: flex; flex-direction: column; }`, `height: 100dvh` en `body`/`#root` y `minHeight: 0; overflowY: auto` en las vistas públicas.
   - Ajustados paddings fluidos y botones `1–6` (`minmax(0, 1fr)`) + `autoCapitalize="none"` en los inputs de usuario/código.
   - **Verificado en vivo en Chrome Android** con escaneo de QR y encuesta completa.
2. **Participación `0/N` y `%` en las tarjetas de módulos ([ProfessorSurveys.jsx](file:///d:/curro/web/edutrack/src/views/profesor/ProfessorSurveys.jsx)):**
   - Consulta `getRosterSummary` para obtener `N` (`effectiveCount`, heredado o personalizado) cuando la instancia aún no tiene `totalAlumnosSnapshot`.
   - Muestra `Part.` (`votos/N`) y el campo `%` en cada tarjeta de campaña, y la **participación media entre campañas** en `FINAL (Media)`.
3. **Protección de `/login` y Palabra de Paso de Departamento ([functions/index.js](file:///d:/curro/web/edutrack/functions/index.js), [authService.js](file:///d:/curro/web/edutrack/src/services/authService.js), [DepartmentPassphraseCard.jsx](file:///d:/curro/web/edutrack/src/components/management/DepartmentPassphraseCard.jsx), [Users.jsx](file:///d:/curro/web/edutrack/src/views/management/Users.jsx), [firestore.rules](file:///d:/curro/web/edutrack/firestore.rules)):**
   - Banner naranja destacado en `/login` para alumnado (*«¿Eres alumno/a y vienes a hacer una encuesta?»* → `/encuestas`).
   - `checkTeacherLoginAccess`: comprueba en servidor si el correo ya existe en `usuarios` antes de disparar Magic Link o reset de contraseña (bloquea al alumnado sin enviar correo ni crear cuenta en Firebase Auth).
   - **Palabra de paso por departamento** (colección `ies_departamento_accesos`, denegada 100 % al cliente en `firestore.rules`, `HMAC-SHA256` con sal aleatoria de 256 bits por departamento):
     - Gestionable **exclusivamente por cada `jefe_departamento`** sobre su propio departamento desde **Usuarios / Profesorado** (`getDepartmentPassphraseStatus`, `manageDepartmentPassphrase`: crear/cambiar y pausar/reactivar altas).
     - En `/login` (`verifyDepartmentPassphraseForLogin`): profesorado nuevo solo puede recibir el Magic Link si introduce una palabra de paso activa válida.
     - En `/register` (`completeTeacherRegistrationWithPassphrase`): alta directa automática con rol **`profesor`** en el IES y departamento vinculados a la palabra de paso (sin aprobación manual ni riesgo de elegir departamento equivocado; se mantiene flujo manual discreto solo para solicitar roles de Jefatura).
   - Limpiada la consulta legacy a `ies_grupos_alumnos` en `Login.jsx`.
4. **Desplegado todo en producción (`https://edutrack-803e0.web.app`):** `firestore:rules`, las 5 nuevas Cloud Functions (`checkTeacherLoginAccess`, `getDepartmentPassphraseStatus`, `manageDepartmentPassphrase`, `verifyDepartmentPassphraseForLogin`, `completeTeacherRegistrationWithPassphrase`) y `hosting`.

### Próximo paso inmediato al retomar mañana
1. **Limpiar pruebas de `PROG · DAW1` y cargar alumnado real de `DAW2`:**
   - En **Jefatura → Alumnado → `DAW1`**: quitar `t1`, `t2`, `t3` (o sustituir por lista real de `DAW1`) y cerrar/purgar o rehacer la instancia de prueba de `PROG · DAW1`.
   - Cargar el alumnado real de `DAW2` en Cloud EducaMadrid y pasar la encuesta real en clase.
2. **Atender cualquier ajuste o bug que salga en la prueba real con `DAW2`:**
   - Valorar añadir actualización en tiempo real (`onSnapshot` sobre `encuesta_instancias` o botón *Actualizar*) en `ProfessorSurveys.jsx` / `DepartmentSurveys.jsx` para ver subir el contador de participación `votos/N` y `%` en directo sin recargar la página.
3. **Antes de pasar a producción definitiva con todo el alumnado:** vaciar `TEMP_TEST_STUDENT_EMAILS` en `src/config/surveysConfig.js` y `functions/surveyCrypto.js`.

---

## Sesión Anterior (11/12/2026 — Trabajo / IES) — Pruebas E2E del Censo Anual (Jefatura + Profesor) y Pulido UX de Modales

### Qué se ha probado y ajustado hoy
1. **Casos de Uso 1 y 2 del Censo Anual verificados en vivo contra Cloud EducaMadrid:**
   - **Jefe de Departamento (`DAW1`):** carga de lista de pruebas (`t1`, `t2`, `t3` → `t1@educa.madrid.org`, `t2@educa.madrid.org`, `t3@educa.madrid.org`), verificada en Cloud EducaMadrid.
   - **Profesor (`PROG · DAW1`):** comprobada la herencia viva de los 3 alumnos del grupo, alta individual (`+t4`), baja/exclusión en módulo (`-t1`) y restauración con `Heredar grupo`.
2. **Mejoras de UX y reglas aplicadas durante la prueba:**
   - **Ayuda de formatos admitidos** (`? Formatos admitidos` con tooltip y desplegable de ejemplos: CSV/Excel de Moodle con nombres y comas finales, correos completos y usuarios cortos como `t1, t2, t3`) en `StudentsRoster.jsx` y `SurveyManageModal.jsx`.
   - **Pie de modal unificado y estado `:disabled` real** en `src/styles/index.css` y `StudentsRoster.jsx`: checkbox de confirmación alineado a la izquierda y botones `Cancelar` + `Sustituir lista` a la derecha, claramente deshabilitados hasta marcar confirmación.
   - **Mensajes explícitos de ámbito no destructivo para el profesor**: aclarado en `Sustituir lista de mi módulo`, `Añadir 1` y `Quitar 1` que los ajustes de impartición solo afectan a esa asignatura y nunca modifican ni destruyen el listado del grupo creado por Jefatura.
   - **Eliminados el 100 % de diálogos nativos (`alert` / `confirm` / `prompt`)**: sustituido el `window.confirm` de *Heredar grupo* por un `Modal` a medida, retirados los 3 `window.prompt` residuales de copia al portapapeles y añadida la regla permanente en `GEMINI.md` y `aicontext.md`.
3. **Desplegado en producción (`https://edutrack-803e0.web.app`).**

### Próximo paso inmediato al retomar en casa
1. **Continuar las pruebas E2E desde el Caso de Uso de Alumnado / Encuestas** (el censo de `DAW1` y `PROG · DAW1` ya está preparado en Cloud EducaMadrid):
   - Publicar campaña (si no está creada aún) y **abrir la encuesta de `PROG · DAW1` en 1 clic** desde el censo anual (`Cloud EducaMadrid`).
   - Abrir ventana de incógnito con el **enlace directo** (`/encuestas/<instanciaId>`) o con `/encuestas` + **código corto de 6 caracteres**:
     - Probar acceso con `t1` (debe **denegar** acceso por haber sido excluido en `PROG`, aunque siga en `DAW1`).
     - Probar votación completa con `t2` y con `t4` (debe permitir votar a ambos).
     - Probar segundo intento con `t2` (debe **bloquear voto duplicado**).
   - Probar desde profesor/jefatura en el modal de la encuesta:
     - **Rehabilitar alumno** (`t2` o incorporar un `t5` tardío con el check de añadir a lista blanca).
     - **Rehacer encuesta** (comprobar borrado de respuestas previas y regeneración de sal/código).
     - **Cerrar y purgar** (comprobar que las respuestas anónimas y comentarios privados se conservan y que `encuesta_secretos` y `encuesta_hashes` quedan vacíos en Firestore).
2. **Antes de pasar a producción real con alumnado:** vaciar `TEMP_TEST_STUDENT_EMAILS` en `src/config/surveysConfig.js` y `functions/surveyCrypto.js` (y limpiar datos de prueba / colecciones legacy en Firestore Console si quedara algún documento antiguo).

---

## Sesión Anterior (11/12/2026 — Casa) — Fase 4 Completada y Desplegada: Censo Anual Cifrado en Cloud EducaMadrid + Encuestas 1-Clic

### Qué se ha hecho y desplegado hoy
1. **Verificación 6/6 en producción (Madrid → Cloud EducaMadrid):**
   - Detectado que Nextcloud en `cloud.educa.madrid.org/public.php/webdav/` exige la cabecera `X-Requested-With: XMLHttpRequest`.
   - Activada la contraseña en el enlace público definitivo (confirmado `401 Unauthorized` sin clave y `303` en web) y confirmados los 6 pasos (`propfind 207`, `put 201 + ETag`, `getAndDecrypt 200 AES-256-GCM`, `etagConflict412 412`, `etagMatch 204`, `cleanupDelete 204`) desde `europe-southwest1` (Madrid).
2. **Backend del censo anual cifrado/hasheado y 2 sales encadenadas:**
   - Creado adaptador desacoplado [functions/cloudEducaStorage.js](file:///d:/curro/web/edutrack/functions/cloudEducaStorage.js) (WebDAV sobre Cloud EducaMadrid, cifrado `AES-256-GCM`, validación estricta de rutas, reintento automático ante `412 Precondition Failed`).
   - Ampliado [functions/surveyCrypto.js](file:///d:/curro/web/edutrack/functions/surveyCrypto.js) con doble sal encadenada (`H_grupo = HMAC-SHA256(sal_grupo + pepper, email)` → `H_voto = HMAC-SHA256(sal_instancia, H_grupo + ":" + campaignGroupId)`), herencia efectiva y diff de listas.
   - Implementadas en [functions/index.js](file:///d:/curro/web/edutrack/functions/index.js): `getRosterSummary`, `manageGroupRoster` (`replace_list`, `add_one`, `remove_one`), `manageImparticionRoster` (`add_one`, `remove_one`, `merge_list`, `replace_list`, `reset_inherit`) y `purgeAcademicYearRoster`.
   - Actualizadas `openSurveyInstance`, `resetSurveyInstance`, `rehabilitateSurveyEmail`, `verifySurveyAccess` y `submitAnonymousSurvey` para abrir en 1 clic desde el censo anual (manteniendo compatibilidad con listado manual puntual).
   - Movida `autoPurgeExpiredSurveys` a `europe-west1` (UE, horario `Europe/Madrid`) porque Cloud Scheduler no está disponible en `europe-southwest1`.
   - Retiradas las funciones temporales `testCloudEducaWebDav` y `testEducaMadridSmtp` (y `window.testCloudEducaWebDav` en [src/config/firebase.js](file:///d:/curro/web/edutrack/src/config/firebase.js)).
3. **Frontend ciego sin PII y blindaje Firestore:**
   - Creado [src/services/rosterService.js](file:///d:/curro/web/edutrack/src/services/rosterService.js) y actualizado [src/services/surveyService.js](file:///d:/curro/web/edutrack/src/services/surveyService.js).
   - Sustituida por completo [src/views/profesor/StudentsRoster.jsx](file:///d:/curro/web/edutrack/src/views/profesor/StudentsRoster.jsx) por la vista ciega del censo anual (solo contadores, Casos de Uso 1 y 2 completos, herencia viva Grupo → Impartición, informe de diferencias y purga anual).
   - Adaptada [src/components/surveys/SurveyManageModal.jsx](file:///d:/curro/web/edutrack/src/components/surveys/SurveyManageModal.jsx) para apertura/reinicio en 1 clic desde Cloud EducaMadrid.
   - Actualizado el aviso Art. 13 RGPD en [src/components/surveys/PrivacyCryptoModal.jsx](file:///d:/curro/web/edutrack/src/components/surveys/PrivacyCryptoModal.jsx).
   - Bloqueadas por completo las colecciones legacy en claro (`ies_grupos_alumnos`, `ies_grupos_censo`, `ies_imparticion_alumnos`) en [firestore.rules](file:///d:/curro/web/edutrack/firestore.rules).
4. **Verificaciones y despliegue:**
   - `npm --prefix functions test`: **11/11** tests pasando (incluidos tests de cifrado GCM, encadenamiento de 2 sales y concurrencia WebDAV 412 en [functions/cloudEducaStorage.test.js](file:///d:/curro/web/edutrack/functions/cloudEducaStorage.test.js)).
   - ESLint: 0 errores, 0 warnings; `npm run build` correcto.
   - **Desplegado en `edutrack-803e0`**: `firestore:rules`, todas las Cloud Functions (13 en `europe-southwest1` + `autoPurgeExpiredSurveys` en `europe-west1`) y Hosting (`https://edutrack-803e0.web.app`).

### Próximo paso inmediato al retomar
1. **Pruebas E2E completas** (en `https://edutrack-803e0.web.app` o en local con `npm run dev`):
   - **Alumnado (Jefe de Dpto.):** cargar/sustituir lista de un grupo, añadir 1 (comprobar detección de duplicado), quitar 1 y comprobar que en Cloud EducaMadrid el archivo `.enc.json` es totalmente ilegible (AES-256-GCM) y que en Firestore hay 0 datos del censo.
   - **Alumnado (Profesor / Imparticiones):** comprobar herencia viva del grupo, *Pasar lista* en modo *Añadir faltantes* (comprobar informe de `ya estaban`, `añadidos` y `no presentes en la lista`) y modo *Sustituir*, *Añadir 1*, *Quitar 1* y *Heredar grupo*.
   - **Encuestas:** abrir instancia en **1 clic** desde el censo anual, escanear QR / abrir `/encuestas/:id`, votar con cuenta de pruebas, probar bloqueo de duplicado, probar *Rehabilitar*, *Rehacer* y *Cerrar y purgar* (verificando que `encuesta_secretos` y `encuesta_hashes` quedan vacíos).
2. **Antes de pasar a producción con alumnado real:** vaciar `TEMP_TEST_STUDENT_EMAILS` en `src/config/surveysConfig.js` y `functions/surveyCrypto.js` (y borrar en Firestore Console cualquier documento antiguo de `ies_grupos_alumnos` / `ies_imparticion_alumnos` si quedara alguno de pruebas previas).

---

## Sesión Anterior (10/12/2026 — Trabajo / IES) — Secretos del Censo en Secret Manager y Despliegue de Diagnóstico WebDAV

### Qué se ha hecho hoy
1. **Confirmada la arquitectura de Censo Anual Cifrado/Hasheado en Cloud EducaMadrid.**
2. **Carpeta definitiva en Cloud EducaMadrid creada y protegida:**
   - Borrada la carpeta temporal `EduTrackTest`.
   - Creada nueva carpeta con enlace público protegido con contraseña fuerte (token y contraseña almacenados únicamente en Firebase Secret Manager).
3. **Los 4 secretos ya están creados en Firebase Secret Manager (`edutrack-803e0`):**
   - `CLOUD_EDUCA_WEBDAV_PASSWORD` (`versions/2`, introducida directamente por el usuario desde terminal).
   - `CLOUD_EDUCA_WEBDAV_TOKEN` (`versions/1`, token guardado únicamente en Secret Manager).
   - `CENSO_HMAC_PEPPER` (`versions/1`, 256 bits aleatorios).
   - `CENSO_AES_KEY` (`versions/1`, 256 bits aleatorios para `AES-256-GCM`).
4. **Función temporal de diagnóstico desplegada en `europe-southwest1` (Madrid):**
   - Añadida [`testCloudEducaWebDav`](file:///home/agaray/antigravity_workspace/edutrack/functions/index.js#L905-L1039) (solo `ADMIN_ROLES`) y desplegada únicamente esa función en `edutrack-803e0` con acceso concedido a los secretos.
   - Expuesto helper solo de desarrollo `window.testCloudEducaWebDav()` en [`src/config/firebase.js`](file:///home/agaray/antigravity_workspace/edutrack/src/config/firebase.js#L23-L30) (`import.meta.env.DEV`).
   - *(Nota: el error de `qrcode` en pantalla era solo porque Vite arrancó antes de terminar `npm install`; ya está instalado).*

### Próximo paso inmediato al retomar en casa
1. **Ejecutar la prueba de conectividad desde Madrid (Paso 3):**
   - Hacer `git pull`, `npm install` (si hace falta en casa) y `npm run dev`.
   - Abrir `http://localhost:5173/` con sesión de administrador, abrir DevTools (`F12` → Console) y ejecutar:
     ```js
     await window.testCloudEducaWebDav()
     ```
   - Confirmar que los 6 pasos (`propfind`, `put`, `getAndDecrypt`, `etagConflict412`, `etagMatch`, `cleanupDelete`) devuelven `ok: true`.
2. **Si el Paso 3 sale todo `ok: true`, comenzar la Fase 4 (implementación del censo anual):**
   - Retirar la función temporal `testCloudEducaWebDav` y `window.testCloudEducaWebDav`.
   - Crear adaptador desacoplado `functions/cloudEducaStorage.js` (WebDAV con `ETag`/`If-Match` y cifrado `AES-256-GCM`).
   - Implementar las Cloud Functions del censo anual (grupo + impartición con herencia viva + apertura de encuesta en 1 clic + purga anual).
   - Sustituir `StudentsRoster.jsx` por el nuevo censo ciego, adaptar `SurveyManageModal.jsx`, actualizar `PrivacyCryptoModal.jsx` y `firestore.rules`, desplegar todo y realizar pruebas E2E.

---

## Sesión Anterior (10/12/2026 — Casa) — Censo Anual Hasheado + Integración Verificada con Cloud EducaMadrid (WebDAV)

### Qué se ha analizado y verificado hoy (sin tocar código de producción aún)
1. **Revisión del estado actual antes de testear encuestas:**
   - El motor nuevo de encuestas (04/12, commit `fda8adc`) ya funciona con lista blanca efímera `HMAC-SHA256` por instancia (`openSurveyInstance`, `rehabilitateSurveyEmail`, `resetSurveyInstance`, `closeAndPurgeSurveyInstance`, `closeAndPurgeCampaign`, `autoPurgeExpiredSurveys`), **sin leer el censo antiguo**.
   - Detectado que la pestaña antigua **`Alumnado`** ([StudentsRoster.jsx](file:///d:/curro/web/edutrack/src/views/profesor/StudentsRoster.jsx)) sigue en el menú lateral y aún guarda `nombre`, `apellidos` y `email` **en claro** en `ies_grupos_alumnos` / `ies_imparticion_alumnos`, desconectada del motor de encuestas. Debe ser retirada/sustituida por el nuevo censo ciego.
2. **Requisitos funcionales definidos por el usuario para el censo anual (sin nombres/correos en claro):**
   - **Caso de uso 1 — Jefe de Departamento (por grupo, p. ej. `DAW1`, `SMR1B`):**
     - Cargar/sustituir el listado de correos del grupo (copia-pega de hoja de cálculo, comas, saltos de línea o Excel/CSV), advirtiendo de que la nueva lista sustituye a la anterior.
     - Añadir 1 alumno (informa si ese correo ya estaba registrado en el grupo o lo añade).
     - Quitar 1 alumno (introduce correo, calcula hash y lo elimina por baja).
     - En pantalla solo se ve el conteo de alumnos (nunca los correos).
   - **Caso de uso 2 — Profesor (por impartición, p. ej. `DWES`, `DWEC`, `SOM`):**
     - Por defecto **hereda en vivo** el listado del grupo al que pertenece.
     - Puede añadir 1 alumno (sin duplicarlo si ya está en el grupo), quitar 1 alumno (baja/convalidación para no falsear estadísticas) o pasar su propia lista (comprueba hashes contra el grupo/impartición, evita duplicados, añade los nuevos e informa exactamente de cuántos alumnos actuales de la impartición **no** estaban en la lista pegada, permitiendo mantenerlos o sincronizar/sustituir).
   - **Criptografía (2 sales encadenadas + `pepper`):**
     - `sal_grupo` (anual, por grupo) → `H_grupo = HMAC-SHA256(sal_grupo + pepper, email)`. Las personalizaciones por impartición guardan `excluidos[]` y `extras[]` sobre `H_grupo` (permitiendo herencia viva y diff exacto).
     - `sal_instancia` (efímera, única por **impartición + campaña**) → al abrir una encuesta en 1 clic, el servidor deriva `H_voto = HMAC-SHA256(sal_instancia, H_grupo)` en `encuesta_hashes`. Al cerrar la encuesta, destruye `sal_instancia` y todos los `H_voto` (0 correlación entre evaluaciones y módulos).
3. **Prueba técnica EXITOSA contra Cloud EducaMadrid (`cloud.educa.madrid.org`, Nextcloud) vía Public WebDAV:**
   - Probado sobre carpeta de pruebas (`EduTrackTest`, ya revocable/borrable) con **Enlace público** configurado en *Personalizar enlace* → **Permitir la subida y la edición**, **Proteger con contraseña** y **sin fecha de caducidad obligatoria**:
     - **Inmune al 2FA** recién implantado en EducaMadrid y **sin usar ni exponer credenciales personales** (acceso estrictamente aislado a esa única carpeta).
     - Sin contraseña / con contraseña errónea: **`401 Unauthorized`** (y en navegador exige contraseña en `/authenticate/showshare`).
     - Con contraseña correcta (`Basic <shareToken>:<sharePassword>` contra `https://cloud.educa.madrid.org/public.php/webdav/`):
       - `PROPFIND` → **`207 Multi-Status`** (listar archivos).
       - `GET` → **`200 OK`** (lectura).
       - `MKCOL` → **`201 Created`** (creación de subcarpetas, p. ej. `cursos/<cursoId>/grupos/` e `imparticiones/`).
       - `PUT` → **`201 Created`** / **`204 No Content`** (escritura/actualización de JSON).
       - **Control de concurrencia nativo (`ETag` + `If-Match`)**: devuelve **`412 Precondition Failed`** ante escrituras simultáneas y `204` si el ETag coincide.
       - `DELETE` → **`204 No Content`** (borrado/purga).
4. **Arquitectura propuesta (pendiente de visto bueno definitivo al retomar en el IES):**
   - **Censo anual 100 % en Cloud EducaMadrid (0 persistencia anual de alumnos en Firestore):** guardar archivos JSON por grupo e impartición en una carpeta dedicada de Cloud EducaMadrid, **hasheados (`HMAC-SHA256`) y cifrados (`AES-256-GCM`)**, con el token del enlace, su contraseña fuerte (32+ chars), la `pepper` y la clave AES únicamente en **Firebase Secret Manager** (nunca en código ni en Firestore).
   - **Firestore** conserva solo los hashes efímeros de votación mientras cada encuesta está abierta (se destruyen al cerrar o expirar).
   - Retirar/sustituir `StudentsRoster.jsx` (y limpiar las colecciones legacy en claro `ies_grupos_alumnos` / `ies_imparticion_alumnos`), y actualizar el aviso Art. 13 RGPD en `PrivacyCryptoModal.jsx` para reflejar con exactitud que el censo anual seudonimizado reside en Cloud EducaMadrid y se purga al fin de curso.

### Próximo paso inmediato al retomar en el trabajo (IES)
1. **Confirmar visto bueno** sobre la arquitectura propuesta (Cloud EducaMadrid cifrado+hasheado + 2 sales encadenadas + casos de uso 1 y 2).
2. **Revocar/borrar la carpeta `EduTrackTest`** en Cloud EducaMadrid y crear la carpeta definitiva (p. ej. `EduTrack_Censo`) con enlace público + contraseña fuerte generada aleatoriamente (guardar token y clave solo en **Firebase Secret Manager**).
3. **Verificación previa en nube (primer hito técnico):** desplegar/probar desde **Cloud Functions (`europe-southwest1`, Madrid)** una lectura/escritura de prueba contra `cloud.educa.madrid.org/public.php/webdav/` para confirmar que no existe bloqueo de IP/WAF hacia Google Cloud.
4. **Implementación por fases** una vez confirmada la conectividad desde Madrid:
   - Adaptador `functions/cloudEducaStorage.js` (WebDAV con `ETag`/`If-Match` y cifrado `AES-256-GCM`, desacoplado pensando en futura migración al servidor del IES).
   - Cloud Functions del censo anual (grupo: reemplazar lista / añadir 1 / quitar 1 / resumen; impartición: heredar / añadir 1 / quitar 1 / analizar y aplicar lista propia; apertura de encuesta en 1 clic leyendo del censo + purga anual).
   - Sustitución de [StudentsRoster.jsx](file:///d:/curro/web/edutrack/src/views/profesor/StudentsRoster.jsx) por el nuevo censo ciego (sin PII en claro), adaptación de [SurveyManageModal.jsx](file:///d:/curro/web/edutrack/src/components/surveys/SurveyManageModal.jsx) y actualización de [PrivacyCryptoModal.jsx](file:///d:/curro/web/edutrack/src/components/surveys/PrivacyCryptoModal.jsx) + [firestore.rules](file:///d:/curro/web/edutrack/firestore.rules).
   - Despliegue y pruebas E2E completas (recordar vaciar `TEMP_TEST_STUDENT_EMAILS` antes de alumnado real).

---

## Sesión Anterior (04/12/2026) — Implementación Completa de Encuestas con Lista Blanca Temporal de Hashes + Garantía Criptográfica

### Qué se ha implementado y verificado en esta sesión
Se ha implementado íntegramente el diseño consensuado en la sesión del 02/12/2026:

1. **Cloud Functions en `europe-southwest1` (Madrid)** ([functions/index.js](file:///d:/Users/agaray/Desktop/edutrack/functions/index.js) y [functions/surveyCrypto.js](file:///d:/Users/agaray/Desktop/edutrack/functions/surveyCrypto.js)):
   - Retirada la función temporal `testEducaMadridSmtp`, `nodemailer` y `window.testEducaSmtp` en `src/config/firebase.js`.
   - `openSurveyInstance`: carga efímera en memoria de correos `@educa.madrid.org`, genera `salDeCampaña` (256 bits) + `campaignGroupId` (solo en `encuesta_secretos`) + código corto `XXXX-XXXX` y guarda únicamente `{ hash: HMAC-SHA256(sal, email + ":" + campaignGroupId), quemado: false }` en `encuesta_hashes`. Cero correos/nombres en BD ni logs.
   - `rehabilitateSurveyEmail`: recalcula el hash en memoria y devuelve `quemado: false` (con opción `addIfMissing` para incorporaciones tardías).
   - `resetSurveyInstance` («Rehacer»): elimina respuestas, comentarios, hashes y sal previos; permite reabrir al instante con nuevo listado y nueva sal o dejarla limpia en `pendiente`.
   - `closeAndPurgeSurveyInstance` y `closeAndPurgeCampaign`: cierran encuesta/convocatoria y destruyen definitivamente `encuesta_secretos` y `encuesta_hashes`, dejando solo respuestas 100 % anónimas.
   - `deleteCampaignSecure`: borra campaña y todos sus artefactos (incluidos secretos y hashes).
   - Flujo público sin Firebase Auth: `getPublicSurveyInfo`, `verifySurveyAccess` y `submitAnonymousSurvey` (transacción atómica con disociación absoluta de respuestas y comentarios privados).
   - `autoPurgeExpiredSurveys` (`onSchedule('every 24 hours')`): cierre y purga automática al vencer `expiresAt` (14 días por defecto).
2. **Reglas de seguridad endurecidas** ([firestore.rules](file:///d:/Users/agaray/Desktop/edutrack/firestore.rules)):
   - `encuesta_secretos` y `encuesta_hashes` denegadas totalmente desde cliente (`allow read, write: if false;`).
   - Retirado todo acceso de alumnos a `ies_grupos_alumnos`, `ies_imparticion_alumnos`, `encuesta_instancias`, `encuesta_plantillas`, `encuesta_participaciones`, `encuesta_respuestas` y `encuesta_comentarios_privados`.
3. **Capa de servicios desacoplada y vistas Frontend**:
   - [src/services/surveyService.js](file:///d:/Users/agaray/Desktop/edutrack/src/services/surveyService.js): encapsula llamadas al backend (preparado para futura migración a EducaMadrid) y extracción en memoria de correos desde texto o archivos Moodle (Excel/CSV).
   - [src/components/surveys/SurveyManageModal.jsx](file:///d:/Users/agaray/Desktop/edutrack/src/components/surveys/SurveyManageModal.jsx): modal unificado (Abrir con carga efímera, QR generado 100 % en local con `qrcode` + enlace/código + mensaje para Aula Virtual, Rehabilitar, Rehacer, Cerrar y purgar).
   - [src/components/surveys/PrivacyCryptoModal.jsx](file:///d:/Users/agaray/Desktop/edutrack/src/components/surveys/PrivacyCryptoModal.jsx): pie de página discreto + enlace **«Más info»** con explicación clara de la certificación criptográfica (`HMAC-SHA256`), la no-permanencia de correos en BD, la disociación del voto, la purga al cierre y el cumplimiento Art. 13 RGPD / AEPD / ENS.
   - Adaptadas [StudentSurveys.jsx](file:///d:/Users/agaray/Desktop/edutrack/src/views/student/StudentSurveys.jsx) (ruta `/encuestas` y `/encuestas/:instanciaId`, sin Firebase Auth), [ProfessorSurveys.jsx](file:///d:/Users/agaray/Desktop/edutrack/src/views/profesor/ProfessorSurveys.jsx) y [DepartmentSurveys.jsx](file:///d:/Users/agaray/Desktop/edutrack/src/views/management/DepartmentSurveys.jsx).
4. **Pruebas y verificaciones realizadas**:
   - `cd functions && npm test`: 7/7 tests pasando (normalización, deduplicación, código corto, HMAC-SHA256, validación de payload y ciclo de vida completo).
   - `npx eslint` sobre todos los archivos nuevos/modificados: 0 errores, 0 warnings.
   - `npm run build`: compilación de producción correcta (`dist/`).

### Próximo paso inmediato al llegar a casa
1. **Desplegar en Firebase (`edutrack-803e0`)** desde un equipo con sesión iniciada en Firebase CLI:
   ```bash
   npx firebase-tools deploy --only firestore:rules,functions,hosting
   ```
   *(Nota: al retirar `testEducaMadridSmtp`, Firebase CLI preguntará si eliminar la función antigua en la nube; confirmar que sí).*
2. **Prueba E2E real en producción**: crear una convocatoria de prueba, abrir un módulo cargando `alberto.garay.canas@gmail.com` (o un correo `@educa.madrid.org`), escanear el QR / abrir `/encuestas/:id`, votar, probar bloqueo de duplicado, probar «Rehabilitar», probar «Cerrar y purgar» y comprobar en Firestore Console que `encuesta_secretos` y `encuesta_hashes` quedan completamente vacíos.
3. **Antes de pasar a producción con alumnado real**: vaciar `TEMP_TEST_STUDENT_EMAILS` tanto en `src/config/surveysConfig.js` como en `functions/surveyCrypto.js`.

---

## Sesión Anterior (02/12/2026 — Taller DAW2) — Encuestas: Lista Blanca Temporal de Hashes + Rehabilitar / Rehacer

### Qué se ha discutido y consensuado en esta sesión
Tras confirmar en la sesión anterior que el SMTP de EducaMadrid exige 2FA desde fuera de la red del IES (impidiendo enviar PINs por correo desde Cloud Functions en Google Cloud), se analizó cómo evitar tanto el reparto individual de códigos (Opción B) como los correos inventados (`prueba1@educa.madrid.org`) sin almacenar datos personales en claro en Firestore:

1. **Descartado pedir el correo sin lista blanca ni PIN:** sin censo ni verificación por correo, cualquiera puede inventarse direcciones `@educa.madrid.org` y generar duplicados fácilmente, asumiendo roce con la DPD sin ganar protección real frente a la Opción A.
2. **Nuevo diseño propuesto (candidato principal para implementar al retomar):**
   - **Carga efímera al abrir encuesta (sin censo permanente):** al abrir una encuesta de un módulo, el profesor pega/importa el listado de correos de ese módulo (p. ej. desde Moodle). Se envían a una **Cloud Function en `europe-southwest1` (Madrid)** que los procesa **solo en memoria** (sin guardarlos ni loguearlos jamás).
   - **Lista blanca temporal de hashes:** la Cloud Function genera una **`salDeCampaña` aleatoria** (guardada solo en servidor / colección inaccesible desde cliente) y un **`idGrupoCampaña`** por campaña/grupo, y calcula `HMAC-SHA256(salDeCampaña, email + ":" + idGrupoCampaña)` para cada alumno. En Firestore solo se almacena esa lista blanca `{ hash, quemado: false }` — **cero correos/nombres en la BD**.
   - **Votación anónima:** el alumno entra por el QR/enlace del módulo, introduce su `@educa.madrid.org` y la Cloud Function recalcula su hash:
     - Si no está en la lista blanca → rechazado (bloquea correos inventados y alumnos ajenos al grupo).
     - Si ya está `quemado: true` → rechazado (bloquea duplicados).
     - Si es válido → guarda la respuesta **totalmente disociada/anónima** y marca `quemado: true`.
   - **Casos de uso de control para el profesor:**
     - **«Rehabilitar»:** si un alumno no puede votar por error o porque un compañero le quemó su correo real, el profesor introduce el correo del afectado, la Cloud Function recalcula el hash y lo devuelve a `quemado: false`.
     - **«Rehacer encuesta»:** ante irregularidades graves (p. ej. sabotaje), el profesor puede borrar todas las respuestas y hashes de esa instancia y republicarla con nueva `salDeCampaña` e `idGrupoCampaña` (pudiendo pasarla controlada en clase).
   - **Cierre y purga total:** al cerrar la encuesta (el propio profesor, el jefe de departamento o cierre automático), **se eliminan todos los hashes y la `salDeCampaña`**, dejando únicamente respuestas 100 % anónimas.
3. **Evaluación de seguridad y normativa asumida:**
   - **Modelo de amenaza:** ningún atacante externo que volcara Firestore obtendría información personal; un atacante interno que ya conociera los correos del IES y además accediera a la sal mientras la campaña esté abierta solo podría saber *quién ha votado*, **nunca qué ha votado** (y al cerrar y purgar, ni eso).
   - **Matiz normativo (RGPD / AEPD):** mientras la campaña esté abierta es **seudonimización temporal** (necesaria para validar/rehabilitar); al cerrar y purgar pasa a ser **100 % anónimo**. Mitigación obligatoria: `salDeCampaña` estrictamente solo en servidor, eliminar el censo permanente (`ies_grupos_alumnos` / `ies_imparticion_alumnos`) y Firebase Auth para alumnos, y mostrar aviso breve de transparencia (Art. 13 RGPD) al alumno.

### Próximo paso inmediato al retomar (en cualquier Antigravity)
- Confirmar luz verde sobre este diseño (**Lista blanca temporal de hashes + Rehabilitar + Rehacer + Cierre y purga**) y detallar el **plan de implementación** antes de tocar código:
  1. Cloud Functions en `europe-southwest1` (Madrid) para abrir campaña/generar hashes, validar/enviar voto anónimo, rehabilitar, rehacer y cerrar/purgar (y retirar la función temporal `testEducaMadridSmtp` + `window.testEducaSmtp`).
  2. Reglas de `firestore.rules` (colecciones de sal y hashes denegadas al cliente; solo Cloud Functions).
  3. Cambios en vistas de Profesor (`ProfessorSurveys.jsx`), Jefe de Departamento (`DepartmentSurveys.jsx`) y Alumno (`StudentSurveys.jsx`, sin Firebase Auth y con aviso Art. 13 RGPD).

---

## Sesión Anterior (01/12/2026 — Mañana) — Diseño Provisional de Encuestas Sin Censo ni Reparto Individual

### Qué se ha analizado y decidido hoy (detalle completo en `docs/PRIVACIDAD_Y_NORMATIVA.md`, sección 6)
Se revisaron alternativas provisionales en Firestore mientras se consigue alojamiento propio en EducaMadrid / servidor del IES, buscando evitar el reparto individual de tokens por Moodle:

1. **Por qué se descartó `hash(correo)` / `hash(usuario) + hash(password)` como solución "anónima":**
   - Para la AEPD sigue siendo **seudonimización** (dato personal) porque los usuarios `@educa.madrid.org` del grupo son enumerables.
   - Sin contraseña permite suplantación; con contraseña propia de EduTrack vuelve el problema de cómo repartirla o evitar secuestro en el primer registro (y nunca se puede pedir la contraseña oficial de EducaMadrid).
2. **Compromiso de las 3 opciones 100 % anónimas sin correo (0 PII):**
   - **A. 1 QR/código compartido por grupo (24 h o más):** 100 % legal y asíncrono, pero no impide duplicados intencionados (incógnito / otro dispositivo).
   - **B. Códigos aleatorios de 1 solo uso (hoja recortable o Moodle):** 100 % legal e impide duplicados, pero requiere reparto individual.
   - **C. Dispensador presencial en clase (QR + PIN 3 min, tope = presentes):** 100 % legal y controla duplicados, pero exige coincidir en el aula.
   - *(También se descartó la solicitud anónima con aprobación del profesor en Home porque el profe aprueba a ciegas y obliga al alumno a entrar dos veces).*
3. **Enfoque provisional elegido para explorar e implementar: QR en Aula Virtual + PIN efímero por correo + Purga total al cerrar**
   - **Paso 1:** El profesor (o jefe de dpto.) abre la encuesta → se genera **1 único QR/enlace** (con código de campaña + `salDeCampaña` aleatoria) para pegar en un post del Aula Virtual.
   - **Paso 2:** El alumno entra, pone su `@educa.madrid.org` y una **Cloud Function en `europe-southwest1` (Madrid)** procesa el correo **solo en memoria** (sin escribirlo en Firestore ni en la colección `mail` ni en logs), envía un PIN temporal por SMTP y guarda únicamente `{ emailHash: HMAC-SHA256(salDeCampaña, email), pinHash, expiresAt }`.
   - **Paso 3:** El alumno introduce el PIN y envía → se guarda la respuesta anónima sin vínculo alguno, se borra el PIN y se marca `emailHash` como quemado (sin censo permanente y sin Firebase Auth en EE. UU.).
   - **Paso 4 (Cierre y purga):** **cada profesor puede cerrar sus propias encuestas** cuando quiera y **el jefe de departamento puede cerrar cualquiera que siga abierta** en todo momento (más cierre automático de seguridad, p. ej. 7 días). Al cerrar, **se eliminan todos los `emailHash` quemados, los PINs temporales y la `salDeCampaña`**.
   - **Matiz normativo asumido como puente provisional:** existe un tratamiento efímero del correo en tránsito en Google Cloud (Madrid), mitigado con aviso breve al alumno (Art. 13 RGPD) y purga inmediata al cerrar mientras se migra al servidor del IES / EducaMadrid.

### Próximo paso inmediato al retomar (actualizado 01/12/2026 — Mañana en el trabajo)
1. **Infraestructura ya verificada y desplegada en `edutrack-803e0`**:
   - Confirmado **plan Blaze + Cloud Functions v2 (Node.js 22) en `europe-southwest1` (Madrid)** activos.
   - Verificado que la extensión `firebase/firestore-send-email` (v0.2.8, que además Firebase retirará el 31/03/2027) estaba usando el **Gmail personal** (`alberto.garay.canas@gmail.com@smtp.gmail.com:465`), que **no** conviene usar para PINs a alumnos por normativa DPD.
   - Creada carpeta `functions/` en el repo (`europe-southwest1`, Node.js 22, `nodemailer`) con función temporal de diagnóstico `testEducaMadridSmtp` (protegida solo para admin) y secretos `SMTP_USER` / `SMTP_PASS` en **Firebase Secret Manager**.
   - **Resultado de la prueba SMTP desde Google Cloud (Madrid):** `smtp01.educa.madrid.org` **SÍ acepta conexiones** desde `europe-southwest1` en puertos `465` y `587` (sin bloqueo de IP), pero devolvió `EAUTH 535 - Invalid login` tanto con `solo_usuario` como con `correo_completo` porque la cuenta tiene **2FA activado con FreeOTP**.
2. **Confirmado en EducaMadrid (`empieza.educa.madrid.org/mis-datos` y `correoweb.educa.madrid.org`)**:
   - EducaMadrid **no dispone de «contraseñas de aplicación»** para SMTP/IMAP.
   - El aviso oficial de `Seguridad 2FA` indica: *"Estás en la red de EducaMadrid y no necesitas autenticación de doble factor (2FA)"*, lo que explica por qué desde **Google Cloud** (fuera de la red de EducaMadrid) `smtp01.educa.madrid.org` rechaza el login con `535 authentication failure`, mientras que desde un **servidor dentro del propio IES** sí funcionaría sin 2FA.
3. **Qué decidir esta tarde en casa**:
   - Como no se puede usar el SMTP de EducaMadrid desde Google Cloud (y no debemos usar Gmail personal para correos de alumnos por normativa DPD), elegir entre:
     - **Vía inmediata 100 % anónima y 0 PII en Firebase (sin correo):** implementar **Opción A** (1 QR por grupo en Aula Virtual con tope `numAlumnos` + bloqueo local) y/o **Opción C** (dispensador presencial en clase con QR + PIN de 2–5 min) + **cierre individual por profesor / jefe de dpto.** (y retirar la función temporal `testEducaMadridSmtp` + `window.testEducaSmtp`).
     - **O avanzar en la capa `src/services/`** para preparar la migración al **servidor propio del IES** (donde además el correo SMTP de EducaMadrid sí funciona sin 2FA por estar dentro de la red de EducaMadrid).

---

## Sesión Anterior (30/11/2026 — Mañana en el trabajo) — Fotos Storage, Directrices permanentes y Alternativas a Firestore en EducaMadrid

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
