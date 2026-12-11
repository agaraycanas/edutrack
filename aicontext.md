# EduTrack - Contexto del Proyecto (AI)

Este fichero sirve como memoria central para que Antigravity (o cualquier IA) pueda retomar el proyecto conociendo su estado, reglas y arquitectura. Se complementa con `GEMINI.md` (reglas auto-cargadas por Antigravity en cualquier equipo), `CONTINUATION_NOTES.md` (estado de la última sesión) y `docs/PRIVACIDAD_Y_NORMATIVA.md`.

## 🔴 REGLAS DE INTERACCIÓN (MANDATORIAS)

1. **Imágenes sin texto**: Si el usuario envía una o varias imágenes **sin texto**, la IA debe responder únicamente con la frase **"Esperando audio"** y no realizar ninguna otra acción.
2. **Comandos Git**: El comando "Haz commit" (o similar) implica siempre: `git add .`, `git commit -m "mensaje"` y **`git push`**.
3. **Foco y Concisión (ESTRICTO)**:
    - Ciñete **exclusivamente** a lo que se pide en la interacción actual.
    - **Prohibido** repetir o resumir tareas/estados de sesiones o turnos anteriores ya cerrados.
    - Si tienes dudas o quieres sugerir algo, **pregunta** siempre antes.
4. **Cero diálogos nativos (`alert`, `confirm`, `prompt`)**: Prohibido usar diálogos nativos del navegador en todo el proyecto; utilizar siempre modales personalizados (`Modal`) y notificaciones propias de la UI.

---

## 🛠 ARQUITECTURA Y STACK

- **Frontend**: React 19 + Vite (`src/`). SPA desplegada en Firebase Hosting.
- **Estilos**: Vanilla CSS moderno (Dark Mode, Glassmorphism).
- **Backend**: Firebase Firestore en **`europe-southwest1` (Madrid)**, Firebase Auth (Magic Link + contraseña, restringido a `@educa.madrid.org`) y Firebase Storage.
- **Seguridad**:
  - `firestore.rules`: RBAC por roles activos en `usuarios/{uid}`, acceso mínimo para alumnos en encuestas y denegación por defecto.
  - `storage.rules`: Solo personal registrado en `usuarios/{uid}` puede leer/subir su propia foto en `profiles/{uid}` (máx. 5 MB, imagen).
  - Sin Google Analytics (`measurementId` eliminado de `src/config/firebase.js`).
- **IES ID**: `ies_rey_fernando` (Identificador del instituto actual).
- **Entorno Local (Herramientas)**:
  - **Node.js**: Node v22 LTS.
  - **Firebase CLI**: Proyecto `edutrack-803e0`.
  - **Git**: Repositorio `https://github.com/agaraycanas/edutrack` (rama `main`).

---

## 📊 ESTADO ACTUAL Y ESPECÍFICOS

### Festivos (Holidays)
- **Colección**: `festivos`.
- **Integridad**: `endDate` debe ser `null` (tipo Firestore) o el campo no existir si es un solo día, **nunca** la cadena de texto `"null"`.
- **Ordenación**: Mostrar siempre los más próximos/recientes primero (`startDate` desc).

### Módulos Implementados
- [x] Repositorio Git, Vite, Firebase Auth (Magic Link + Contraseña `@educa.madrid.org`), GlobalRouter y ProtectedRoute.
- [x] DashboardLayout, Home, Login, Register, Approvals, Users, ProfileModal y OrlaModal.
- [x] Gestión de Cursos Académicos, Departamentos, Estudios, Asignaturas, Grupos, Imparticiones y Festivos.
- [x] Vistas de Profesor: Horarios, Programaciones, Seguimiento de Programación, Ausencias, Censo de Alumnado (`StudentsRoster.jsx`) y Encuestas (`ProfessorSurveys.jsx`).
- [x] Gestión de Encuestas de Calidad (`DepartmentSurveys.jsx`) y Portal de Alumnado (`StudentSurveys.jsx`).
- [x] Blindaje inicial de `firestore.rules`, `storage.rules` y eliminación de `measurementId` (30/11/2026).

---

## 🚀 PRÓXIMOS PASOS ACTIVOS

1. **Privacidad de Alumnado (Prioridad inmediata — ver `docs/PRIVACIDAD_Y_NORMATIVA.md`)**:
   - Decidir e implementar el rediseño de encuestas sin PII de alumnos (Nivel 1: tokens anónimos de un solo uso sin censo ni Firebase Auth para alumnos), o bien cifrado cliente + trámite con DPD Madrid (Nivel 2) o autohospedaje en servidor del IES (Nivel 3).
   - Verificaciones manuales en Firebase Console (desactivar Analytics/Data Sharing, revisar CDPA) y limpiar `TEMP_TEST_STUDENT_EMAILS` antes de producción.
2. **Mantenimiento / Pendientes previos (ver `TODO.md` y `CONTINUATION_NOTES.md`)**:
   - Limpieza de festivos (`endDate: "null"` -> `null`) y normalización de datos de Chema.
