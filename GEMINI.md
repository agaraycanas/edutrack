# EduTrack — Reglas de Workspace y Memoria Persistente (Antigravity)

Este archivo se carga automáticamente al abrir el repositorio **EduTrack** en Antigravity desde cualquier equipo o ubicación.

## Reglas de Interacción (Obligatorias)

1. **Imágenes sin texto**: Si el usuario envía una o varias imágenes **sin texto**, responde únicamente con la frase **"Esperando audio"** y no realices ninguna otra acción.
2. **Comandos Git y Deploy**:
   - Cuando el usuario pida "Haz commit" (o similar), ejecuta siempre el flujo completo: `git add .`, `git commit -m "mensaje"` y `git push`.
   - **`cpd`** (*Commit + Push + Deploy*): Ejecuta el flujo completo de `git add .`, `git commit -m "mensaje"`, `git push`, `npm run build` y despliegue en Firebase (`firebase deploy --only hosting`, o incluir `functions`/`firestore:rules`/`storage` si hubo cambios en ellos).
   - **Etiquetas de ubicación**: Cuando se conozca desde qué equipo/ubicación se trabaja, incluir la etiqueta correspondiente (en el mensaje de commit o en `CONTINUATION_NOTES.md`):
     - Trabajo (IES): **`Taller DAW2`**, **`Taller DAW1`**, y equipo del departamento *(etiqueta pendiente de confirmar por el usuario cuando trabaje desde allí)*.
     - Casa: **`Estudio`** y **`Portátil`**.
3. **Foco y concisión**:
   - Cíñete estrictamente a lo solicitado en el turno actual.
   - No repitas ni resumas tareas ya cerradas de sesiones anteriores salvo que el usuario lo pida.
   - Si hay dudas o sugerencias fuera de alcance, pregunta antes.
4. **Idioma**: Responde en español.
5. **Prohibido usar diálogos nativos del navegador (`alert`, `confirm`, `prompt`)**: Nunca utilizar `window.alert`, `window.confirm` ni `window.prompt` en ninguna vista o componente del proyecto. Usar siempre modales a medida (`Modal`) y notificaciones (`toast` / banners en la interfaz).
6. **Google Drive estrictamente en solo lectura**: Cuando se utilice el plugin de Google Drive (`gdrive`), usar **exclusivamente** comandos `gdrive readonly ...` y únicamente sobre carpetas o archivos autorizados explícitamente por el usuario en la sesión. Nunca ejecutar comandos `gdrive mutate ...` (subir, editar, mover, renombrar, compartir o borrar) salvo autorización expresa para esa acción concreta.

## Requisitos Permanentes de Seguridad, Privacidad y Arquitectura

- **Cumplimiento Comunidad de Madrid (obligatorio en todo desarrollo futuro)**: Todo lo que se implemente a partir de ahora debe plegarse estrictamente a los requerimientos de seguridad y privacidad de la Comunidad de Madrid (RGPD, LOPDGDD, AEPD, ENS y directrices de la DPD de la Consejería de Educación / EducaMadrid; ver `docs/PRIVACIDAD_Y_NORMATIVA.md`).
  - No debilitar reglas de acceso (`firestore.rules` / `storage.rules`), no introducir telemetría/analítica externa ni exponer datos personales (especialmente de alumnado) a terceros no autorizados.
- **Preparación para migración a EducaMadrid**: Está prevista a corto plazo una migración desde Firestore hacia un espacio/servidor en **EducaMadrid**. Evitar acoplamientos innecesarios a servicios propietarios de Firebase/Google y mantener la lógica de negocio y acceso a datos lo más limpia y desacoplada posible.
- **Mantenimiento vivo de la Guía de Recuperación (`docs/GUIA_RECUPERACION.md`)**: Siempre que se añada o modifique un secreto en Secret Manager, una colección crítica en Firestore, una Cloud Function con región/configuración especial, una extensión de Firebase, un almacenamiento externo (Cloud EducaMadrid) o un paso necesario de despliegue/restauración, actualizar inmediatamente `docs/GUIA_RECUPERACION.md` y su registro de cambios.

## Continuidad entre Sesiones y Equipos

Para mantener el contexto sincronizado entre cualquier ubicación vía Git:
- Al iniciar trabajo sobre temas en curso o si el usuario retoma una sesión previa, consulta:
  - `aicontext.md` — Estado general del proyecto, stack y arquitectura.
  - `CONTINUATION_NOTES.md` — Bitácora activa de la última sesión y próximos pasos inmediatos.
  - `docs/PRIVACIDAD_Y_NORMATIVA.md` — Análisis normativo (RGPD/LOPDGDD/AEPD/ENS/DPD Comunidad de Madrid/EducaMadrid), medidas ya aplicadas y opciones para datos de alumnos.
  - `docs/ARQUITECTURA_PRIVACIDAD_DOCENTE.md` — Diseño de privacidad, visibilidad y custodia para valoraciones docentes.
  - `docs/GUIA_RECUPERACION.md` — Inventario de backups/secretos y procedimiento de recuperación ante desastres.
  - `TODO.md` — Pendientes generales.
- Cuando se cierren hitos relevantes o el usuario pida guardar contexto antes de hacer commit/push, actualiza `CONTINUATION_NOTES.md` (y `aicontext.md` / `docs/` si cambió la arquitectura o decisiones clave) para que cualquier otra sesión en otro equipo herede el estado exacto.
