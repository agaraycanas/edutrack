# Guía de Recuperación ante Desastres (Disaster Recovery) — EduTrack

> **Última actualización:** 18/12/2026  
> **Proyecto Firebase actual:** `edutrack-803e0` (Región principal: `europe-southwest1` — Madrid)  
> **Repositorio Git:** `https://github.com/agaraycanas/edutrack.git`  
> **Regla de mantenimiento:** Este documento **debe actualizarse** cada vez que se añada un nuevo secreto en Secret Manager, una nueva colección crítica de Firestore, una Cloud Function programada/región especial, una extensión de Firebase o un almacenamiento externo (regla registrada en `GEMINI.md`).

---

## 1. Resumen Ejecutivo: Qué hay que guardar (Los 5 Bloques)

Para poder reconstruir EduTrack al **100 % desde cero** ante una catástrofe total (pérdida de PC + borrado/bloqueo de Firebase + caída de GitHub), necesitas conservar **5 cosas** (y **nunca** subir los bloques 2, 3 ni 4 a GitHub):

| # | Bloque | Qué contiene | Dónde vive hoy | Criticidad | Frecuencia de copia |
| :---: | :--- | :--- | :--- | :---: | :--- |
| **1** | **Código fuente e infraestructura** | `src/`, `functions/`, `docs/`, `firebase.json`, `.firebaserc`, `firestore.rules`, `firestore.indexes.json`, `storage.rules`, `cors.json`, `package.json` | GitHub (`main`) + copia local | Alta | Automática en cada `git push` (+ bundle offline trimestral) |
| **2** | **Secretos de cifrado y WebDAV (4 claves)** | `CENSO_AES_KEY`, `CENSO_HMAC_PEPPER`, `CLOUD_EDUCA_WEBDAV_TOKEN`, `CLOUD_EDUCA_WEBDAV_PASSWORD` | **Solo en Firebase Secret Manager** | **CRÍTICA** (sin `CENSO_AES_KEY` los `.enc.json` son irrecuperables) | **1 vez** + cada vez que se rote/añada un secreto |
| **3** | **Datos cifrados en Cloud EducaMadrid** | Carpeta dedicada (`cursos/<cursoId>/grupos/*.enc.json`, `imparticiones/*.enc.json` e `historico_docentes/<iesId>/<dept>.enc.json`) | `cloud.educa.madrid.org` | Alta | Mensual / tras carga de censo o cierre de evaluación |
| **4** | **Base de datos Firestore + Auth + Storage** | Colecciones vivas de EduTrack, usuarios de Auth (con sus **UIDs**) y fotos `profiles/*` | Firebase (`edutrack-803e0`) | **CRÍTICA** | Al cierre de cada evaluación y fin de curso |
| **5** | **Configuración de Consola + Fuentes originales** | Configuración de Auth/Blaze/Regiones/CORS + archivos Excel originales de encuestas históricas (2015–2026) | Firebase Console + archivo local/Cloud del IES | Media-Alta | Al cambiar configuración o cerrar curso |

---

## 2. Inventario Exacto de Secretos y Archivos a Custodiar Offline

Guarda estos elementos en un **gestor de contraseñas cifrado** (p. ej. **KeePassXC** o **Bitwarden**) y una copia de respaldo en **USB cifrado / sobre cerrado del departamento** (nunca en Git, correo en claro ni Firestore):

### A. Los 4 Secretos de Firebase Secret Manager (`edutrack-803e0`)

**Opción 1 — Navegador web (sin instalar nada):**
1. Abrir `https://console.cloud.google.com/security/secret-manager?project=edutrack-803e0`.
2. Entrar en cada uno de los 4 secretos → en la versión *Habilitada*, pulsar `⋮` → **Ver valor del secreto** y copiarlo al gestor de contraseñas cifrado.

**Opción 2 — PowerShell (usando `npx`, sin instalar `firebase-tools` globalmente):**

```powershell
npx -y firebase-tools@latest login
npx -y firebase-tools@latest functions:secrets:access CENSO_AES_KEY --project edutrack-803e0
npx -y firebase-tools@latest functions:secrets:access CENSO_HMAC_PEPPER --project edutrack-803e0
npx -y firebase-tools@latest functions:secrets:access CLOUD_EDUCA_WEBDAV_TOKEN --project edutrack-803e0
npx -y firebase-tools@latest functions:secrets:access CLOUD_EDUCA_WEBDAV_PASSWORD --project edutrack-803e0
```

Qué hace cada uno:
- **`CENSO_AES_KEY`** (64 caracteres hex = 256 bits): cifra/descifra (`AES-256-GCM`) los archivos `.enc.json` en Cloud EducaMadrid. **Si se pierde junto con el proyecto Firebase, esos archivos no se pueden descifrar jamás.**
- **`CENSO_HMAC_PEPPER`** (256 bits): sal global para `HMAC-SHA256` del censo y rate-limits. Si se pierde, el censo del curso actual tendría que recargarse desde Moodle.
- **`CLOUD_EDUCA_WEBDAV_TOKEN`** y **`CLOUD_EDUCA_WEBDAV_PASSWORD`**: credenciales del enlace público con contraseña de la carpeta dedicada en `cloud.educa.madrid.org/public.php/webdav/`. *(También pueden regenerarse desde tu cuenta de Cloud EducaMadrid creando un nuevo enlace compartido sobre la misma carpeta).*

### B. Archivos de Copia de Seguridad Periódica (Carpeta local cifrada `Backup_EduTrack_YYYY-MM-DD/`)

1. **`secrets` (en KeePassXC / Bitwarden)**: los 4 valores anteriores.
2. **`edutrack-repo.bundle`**: copia completa del repositorio Git con todo el historial (ejecutar en la raíz del proyecto):
   ```powershell
   git bundle create "D:\Backup_EduTrack\edutrack-repo.bundle" --all
   ```
3. **`auth-users.json`**: exportación de usuarios de Firebase Auth **conservando los UIDs exactos** (imprescindible para que `usuarios/{uid}`, `profesorId` y `profesorUid` sigan coincidiendo tras restaurar):
   ```powershell
   npx -y firebase-tools@latest auth:export "D:\Backup_EduTrack\auth-users.json" --format=json --project edutrack-803e0
   ```
4. **`firestore-export/`** (sin necesidad de instalar `gcloud` en Windows):
   - Abrir `https://console.cloud.google.com/firestore/databases/-default-/import-export?project=edutrack-803e0` → **Exportar** → *Base de datos completa* → elegir el bucket dedicado en Madrid **`edutrack-803e0-backups-madrid`** (`europe-southwest1`, ya creado; nota: el bucket por defecto `edutrack-803e0.firebasestorage.app` está en `us-east1` y Firestore no permite exportar allí).
   - Descargar el volcado desde **Cloud Shell (`>_`)** en el navegador:
     `rm -rf firestore-export firestore-backup.zip && mkdir -p firestore-export && gcloud storage cp -r gs://edutrack-803e0-backups-madrid/* ./firestore-export/ && zip -r firestore-backup.zip firestore-export`
   - Descargar `firestore-backup.zip` (`⋮` → *Descargar* → `/home/<usuario>/firestore-backup.zip`) y luego vaciar el bucket temporal con `gcloud storage rm -r gs://edutrack-803e0-backups-madrid/* && rm -rf firestore-export firestore-backup.zip`.
5. **`storage-profiles/`**: fotos de perfil (`profiles/{uid}`) desde `https://console.cloud.google.com/storage/browser/edutrack-803e0.firebasestorage.app/profiles?project=edutrack-803e0` (o con Cloud Shell `>_`).
6. **`Edutrack/` (`cloud-educamadrid.zip`)**: descarga directa desde `cloud.educa.madrid.org` de la carpeta dedicada del censo/históricos cifrados.
7. **`fuentes-historicas/`**: copias originales de las hojas de cálculo históricas de encuestas (2015–2026) como respaldo independiente de la app.

---

## 3. Inventario de Colecciones de Firestore (Referencia de Integridad)

Al verificar un backup o una restauración de Firestore, las colecciones activas son:

- **Estructura institucional:** `ies`, `departamentos`, `cursos_academicos`, `festivos`, `oferta_educativa`, `ies_estudios`, `ies_asignaturas`, `ies_grupos`, `ies_imparticiones`, `ies_departamento_config`, `ies_departamento_accesos`.
- **Usuarios y accesos:** `usuarios` (clave = `uid` de Auth), `solicitudes`, `mail`.
- **Gestión docente:** `ies_programacion_temas`, `profesor_programaciones`, `profesor_horarios`, `profesor_ausencias`.
- **Encuestas de calidad:** `encuesta_plantillas`, `encuesta_campanas`, `encuesta_instancias`, `encuesta_respuestas`, `encuesta_comentarios_privados`, `encuesta_privacidad_docente` (preferencias de visibilidad y acuse de privacidad, solo servidor), `encuesta_historicos` (legacy hasta migración a Cloud EducaMadrid), `encuesta_historicos_modulos` (agregados anónimos por módulo).
- **Temporales / efímeras (no críticas en backup, se regeneran o purgan solas):** `encuesta_secretos`, `encuesta_hashes`, `encuesta_grupo_accesos`, `encuesta_rate_limits`.
- **Legacy bloqueadas (vacías/en desuso):** `ies_grupos_alumnos`, `ies_grupos_censo`, `ies_imparticion_alumnos`, `encuesta_participaciones`.

---

## 4. Procedimiento Paso a Paso: Recuperación Total desde Cero

### Escenario A — Solo se ha roto/borrado el deploy (Hosting, Functions o Rules), pero el proyecto Firebase `edutrack-803e0` sigue vivo

Es el escenario más rápido (~5 minutos). Los datos de Firestore, Auth, Storage y los 4 secretos de Secret Manager **siguen intactos**:

```powershell
# 1. Clonar repositorio (o restaurar desde edutrack-repo.bundle)
git clone https://github.com/agaraycanas/edutrack.git
cd edutrack

# 2. Instalar dependencias (Node 22 requerido para functions)
npm install
npm --prefix functions install

# 3. Verificar tests y build
npm --prefix functions test
npm run build

# 4. Iniciar sesión en Firebase y redesplegar todo
firebase login
firebase use edutrack-803e0
firebase deploy --only firestore:rules,firestore:indexes,storage,functions,hosting
```

---

### Escenario B — Catástrofe Total (Nuevo proyecto Firebase desde cero)

#### Paso 1. Requisitos previos en el equipo
- **Node.js 22 LTS** (`functions/package.json` requiere `"node": "22"`).
- **Git**, **Firebase CLI** (`npm i -g firebase-tools`) y **Google Cloud CLI (`gcloud`)**.

#### Paso 2. Recuperar el código fuente
```powershell
# Desde GitHub:
git clone https://github.com/agaraycanas/edutrack.git
# O desde copia offline si GitHub no estuviera disponible:
git clone edutrack-repo.bundle edutrack
cd edutrack
npm install
npm --prefix functions install
```

#### Paso 3. Crear y configurar el nuevo proyecto Firebase
1. Crear nuevo proyecto en [Firebase Console](https://console.firebase.google.com/) y activar **Plan Blaze** (obligatorio para Cloud Functions v2, Secret Manager y Cloud Scheduler).
2. **Desactivar Google Analytics** y opciones de *Compartir datos / mejorar productos* (cumplimiento RGPD/CAM). Aceptar el **Cloud Data Processing Addendum (CDPA)** en Google Cloud Console.
3. **Cloud Firestore:** crear base de datos `(default)` en región **`europe-southwest1` (Madrid)**.
4. **Firebase Storage:** habilitar bucket por defecto en UE (`europe-southwest1` o multi-región UE).
5. **Firebase Authentication:**
   - Habilitar proveedor **Correo electrónico/contraseña** y activar **Enlace de correo electrónico (Magic Link sin contraseña)**.
   - Configurar idioma de plantillas de correo en **Español**.
   - En *Configuración → Dominios autorizados*, comprobar que consten el dominio de Hosting (`<nuevo-proyecto>.web.app`) y `localhost`.
6. **Registrar App Web** en Firebase Console y actualizar `firebaseConfig` en `src/config/firebase.js` y el ID del proyecto en `.firebaserc`.
7. **Aplicar CORS al bucket de Storage** (para carga/edición de fotos de perfil):
   ```powershell
   gcloud storage buckets update gs://<NUEVO_BUCKET> --cors-file=cors.json
   ```

#### Paso 4. Restaurar los 4 secretos en Secret Manager
Ejecutar uno a uno e introducir los valores guardados en tu gestor de contraseñas:

```powershell
firebase use <NUEVO_PROYECTO_ID>
firebase functions:secrets:set CENSO_AES_KEY
firebase functions:secrets:set CENSO_HMAC_PEPPER
firebase functions:secrets:set CLOUD_EDUCA_WEBDAV_TOKEN
firebase functions:secrets:set CLOUD_EDUCA_WEBDAV_PASSWORD
```

*(Si también se recreó la carpeta de Cloud EducaMadrid desde `cloud-educamadrid.zip`, genera un nuevo enlace público con permiso de edición y contraseña fuerte en `cloud.educa.madrid.org`, e introduce ese nuevo token y contraseña en `CLOUD_EDUCA_WEBDAV_TOKEN` y `CLOUD_EDUCA_WEBDAV_PASSWORD`; mantén intactas `CENSO_AES_KEY` y `CENSO_HMAC_PEPPER` para poder leer los `.enc.json` existentes).*

#### Paso 5. Restaurar Usuarios (Auth), Firestore y Storage
> **Orden importante:** restaurar **Auth primero** para preservar los UIDs originales.

```powershell
# 1. Restaurar usuarios de Authentication (con sus UIDs originales)
firebase auth:import auth-users.json --project <NUEVO_PROYECTO_ID>

# 2. Restaurar Cloud Firestore (subir carpeta firestore-export a un bucket GCS si está en local)
gcloud firestore import gs://<BUCKET_TEMPORAL>/firestore-YYYY-MM-DD --project=<NUEVO_PROYECTO_ID>

# 3. Restaurar fotos de perfil en Storage
gcloud storage cp -r ./storage-profiles/* gs://<NUEVO_BUCKET>/profiles/
```

#### Paso 6. Desplegar Reglas, Índices, Cloud Functions y Hosting
```powershell
npm --prefix functions test
npm run build
firebase deploy --only firestore:rules,firestore:indexes,storage,functions,hosting --project <NUEVO_PROYECTO_ID>
```

> **Nota sobre regiones de Cloud Functions:** todas las funciones se despliegan en **`europe-southwest1` (Madrid)**, excepto la tarea programada `autoPurgeExpiredSurveys` que se despliega en **`europe-west1` (Bélgica, UE)** porque Cloud Scheduler no opera en `europe-southwest1`. Esto ya viene configurado en código (`functions/index.js`).

#### Paso 7. Verificación post-recuperación
1. Iniciar sesión en `/login` con cuenta superadmin (`agaraycanas@educa.madrid.org`).
2. Comprobar que cargan Centros, Departamentos, Profesorado, Imparticiones y Encuestas.
3. En **Alumnado**, verificar que `getRosterSummary` lee y descifra correctamente los contadores de Cloud EducaMadrid (confirma que los 4 secretos WebDAV + AES-256-GCM funcionan).
4. En **Encuestas → Histórico**, verificar que cargan las gráficas y tablas históricas.
5. Verificar que el bloqueo de `/login` a cuentas no docentes (`checkTeacherLoginAccess`) y el acceso público `/encuestas` responden correctamente.

---

## 5. Notas para Futura Migración a Servidor del IES / EducaMadrid

Cuando EduTrack migre fuera de Firebase a servidor propio:
- El almacenamiento cifrado de Cloud EducaMadrid (`functions/cloudEducaStorage.js`) es 100 % estándar WebDAV + `AES-256-GCM` (Node `node:crypto`), por lo que con `CENSO_AES_KEY` y `CENSO_HMAC_PEPPER` los archivos se leen directamente sin depender de Firebase.
- Las exportaciones de Firestore + Auth (`firestore-export` + `auth-users.json`) constituyen el punto de partida limpio para importar a PostgreSQL / SQLite / PocketBase.

---

## 6. Registro de Cambios en esta Guía

- **18/12/2026 (2):** Añadida colección `encuesta_privacidad_docente` (solo servidor), ruta cifrada `historico_docentes/<iesId>/<dept>.enc.json` en Cloud EducaMadrid (mismo secreto `CENSO_AES_KEY`), 6 Cloud Functions de privacidad/histórico soberano en `europe-southwest1` y bucket de exportación verificado en Madrid (`edutrack-803e0-backups-madrid`).
- **18/12/2026:** Creación inicial de la guía con inventario completo de secretos (`CENSO_AES_KEY`, `CENSO_HMAC_PEPPER`, `CLOUD_EDUCA_WEBDAV_TOKEN`, `CLOUD_EDUCA_WEBDAV_PASSWORD`), colecciones Firestore, Storage, Auth, regiones y procedimientos de recuperación Escenario A y B.
