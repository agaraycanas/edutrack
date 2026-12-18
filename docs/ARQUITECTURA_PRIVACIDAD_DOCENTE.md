# Arquitectura de Privacidad, Visibilidad y Respaldo Normativo para Valoraciones Docentes

> **Fecha:** 18/12/2026  
> **Estado:** Documento de diseño y reflexión previa a implementación (sin desplegar hasta decisión final).  
> **Objetivo:** Blindar técnica y jurídicamente los datos de evaluación docente en EduTrack frente a la normativa de la Comunidad de Madrid (RGPD, LOPDGDD, ENS y directrices de la DPD de la Consejería de Educación), evitando cualquier conflicto laboral, sindical o administrativo, **sin perder información** y con una arquitectura flexible para ajustar visibilidades en el futuro.

---

## 1. Diagnóstico Honesto: ¿Dónde está el riesgo real?

Aunque la mayor sensibilidad social recae sobre los menores/alumnado, **la normativa de protección de datos aplica exactamente igual al personal docente**:

1. **Son datos personales de evaluación laboral (riesgo elevado):**
   - Una puntuación numérica vinculada a un profesor (`profesorNombre`, `profesorEmail`, `profesorUid`, `profesorSiglas`), su serie histórica y los comentarios abiertos de sus alumnos son datos personales de evaluación de desempeño profesional (Art. 4.1 y Art. 35.3 RGPD).
   - En el entorno laboral/funcionarial existe una relación jerárquica: el riesgo práctico de una queja o reclamación ante Dirección, sindicatos, Inspección o AEPD suele venir más fácilmente de un docente molesto (o de un ex-compañero) que de un alumno.
2. **Los 4 puntos de fricción actuales en el código/BD:**
   - **`encuesta_historicos` en Firestore (Google Cloud):** almacena nombres, correos y notas de 11 cursos (2015–2026), incluyendo **ex-docentes** que ya no están en el centro, sin plazo de supresión (Art. 5.1.e) ni deber de información previa (Art. 14).
   - **`encuesta_comentarios_privados` en `firestore.rules`:** la UI indica *"solo para el profesor"*, pero la regla actual (`resource.data.profesorId == request.auth.uid || isManager()`) permite leerlos a responsables (`isManager()`).
   - **`isManager()` sin acotar por `iesId` ni `departamento`** en las reglas de `encuesta_*`.
   - **Re-identificación indirecta en vistas de módulo:** si un módulo solo lo imparte 1 docente en un año concreto, mostrar la nota de ese módulo al departamento señala indirectamente a esa persona aunque se oculte el nombre.

> **Conclusión clave:** La mejor forma de no tener nunca un problema con nadie —ni con compañeros ni con la Administración— es aplicar **tres defensas simultáneas**:
> 1. **Soberanía del dato:** sacar los datos nominales docentes de Firestore y alojarlos cifrados en **Cloud EducaMadrid** (misma vía oficial CAM ya operativa para el censo de alumnado).
> 2. **Privacidad por defecto + control del propio docente:** que el profesor controle con quién comparte sus datos nominales y que sus comentarios abiertos sean **siempre** estrictamente privados.
> 3. **Respaldo institucional y transparencia:** aprobar el funcionamiento en reunión de departamento (acta / PGA) y mostrar un aviso claro de **Política de privacidad y RGPD** en cada vista de estadísticas.

---

## 2. Separación de Datos en 3 Capas (Arquitectura Robusta y Reversible)

Para poder cambiar el nivel de visibilidad en el futuro **sin perder información**, debemos separar **dónde y cómo se guarda el dato** de **quién tiene permiso para verlo**:

| Capa | Qué contiene | Dónde reside | Quién puede leerla |
| :--- | :--- | :--- | :--- |
| **Capa 1 — Estadística agregada institucional** | Evolución del **Departamento**, por **Ciclo** (`DAM`, `DAW`, `SMR`, `IFC`) y medias agregadas de **Módulo** (sin nombre, correo, siglas ni UID). | **Firestore (`europe-southwest1`, Madrid)** | Personal del departamento (con salvaguarda anti-reidentificación en módulos unipersonales si el docente no comparte). |
| **Capa 2 — Resultados numéricos nominales del docente** | Notas por módulo/campaña e histórico de docentes **en activo** (más política de visibilidad individual). | **Cloud EducaMadrid (`AES-256-GCM`)**, servido solo vía Cloud Function autenticada. **0 registros nominales en Firestore.** | Controlado en servidor según el selector de visibilidad elegido por el docente (o política acordada en acta). |
| **Capa 3 — Comentarios abiertos del alumnado** | Texto libre anónimo del alumnado sobre el módulo. | **Cloud EducaMadrid (`AES-256-GCM`)** (o Firestore con regla estricta solo propietario durante la campaña y posterior volcado/purga). | **EXCLUSIVAMENTE el propio profesor evaluado** (`profesorId == uid`). Jamás Jefatura, Dirección ni Superadmin. |

### Por qué esta arquitectura es robusta y reversible
- **Sin pérdida de datos:** mientras el docente no solicite una anonimización irreversible, sus datos existen completos y cifrados en Cloud EducaMadrid.
- **Visibilidad como capa lógica en servidor:** la Cloud Function consulta la preferencia de visibilidad del docente (y las reglas del departamento) en cada petición. Si hoy un docente está en *"Solo yo"* y mañana decide compartir con *"Jefatura de Departamento"*, el cambio es instantáneo sin migraciones ni pérdida histórica.
- **Desacoplada para futura migración al servidor del IES:** al igual que `cloudEducaStorage.js`, toda la lectura/escritura pasa por un adaptador único fácilmente sustituible por PostgreSQL/SQLite local.

---

## 3. Diseño del Selector *"¿Con quién comparto esta información?"*

Para resolver la duda sobre las opciones de compartición (incluida la opción *"Con nadie / solo agregados"*), conviene distinguir claramente entre **visibilidad reversible** (Niveles 1–3) y **anonimización irreversible** (Nivel 0).

### Opciones propuestas en el panel del profesor

1. **Solo yo *(Recomendada por defecto — Privacidad desde el diseño, Art. 25 RGPD)***
   - **Notas numéricas:** visibles **únicamente** por el propio profesor (herramienta de autoevaluación personal).
   - **Comentarios abiertos:** solo el profesor.
   - **Impacto en estadísticas del departamento:** sus puntuaciones **SÍ** se suman a la media global del **Departamento** y del **Ciclo** (donde concurren varios profesores/módulos y no es posible identificarle). En el desglose *Por Módulo*, su año concreto queda oculto (`Privado`) para terceros para evitar la re-identificación indirecta en módulos impartidos por una sola persona.
   - **Reversible:** Sí, en cualquier momento.

2. **Yo + Jefatura de Departamento**
   - **Notas numéricas:** visibles por el profesor y el Jefe/a de su Departamento (para coordinación pedagógica y memoria anual).
   - **Comentarios abiertos:** **siguen siendo solo para el profesor** *(regla inamovible recomendada)*.
   - **Impacto en estadísticas:** visible en la ficha departamental y en la vista por módulo para Jefatura.
   - **Reversible:** Sí, en cualquier momento.

3. **Yo + Jefatura de Departamento y Jefatura de Estudios / Dirección**
   - **Notas numéricas:** visibles por el profesor, Jefe/a de Departamento y Jefatura de Estudios / Dirección del centro.
   - **Comentarios abiertos:** **solo el profesor**.
   - **Reversible:** Sí, en cualquier momento.

4. **Anonimizar al cerrar *(solo conservar datos agregados del grupo/departamento)*** — *(Resolución de la duda sobre "Con nadie")*
   - **¿Qué hace exactamente?** Permite que el alumnado realice la encuesta de calidad del módulo/grupo con normalidad, pero **al cerrarse la campaña** (o en el momento en que el profesor pulse *"Anonimizar mis datos"*):
     - Se **eliminan irreversiblemente** los comentarios abiertos y cualquier vínculo nominal (`profesorUid`, `profesorEmail`, `profesorNombre`) de las respuestas.
     - Únicamente permanece la contribución numérica **anónima** a la media global del Departamento y del Ciclo (no queda ficha individual consultable ni para el propio profesor ni para nadie).
   - **¿Por qué "anonimizar" y no "borrar todo"?**
     - Al eliminar el vínculo con el docente y los comentarios, el dato agregado deja de ser dato personal (Considerando 26 RGPD).
     - Así el profesor tiene garantía absoluta de que **no existe ningún registro sobre su persona**, y el departamento mantiene la integridad estadística de su memoria anual.
   - **Salvaguarda UX:** como esta opción es **irreversible**, debe mostrarse visualmente separada (en un desplegable/sección *"Opciones avanzadas de privacidad"* o con modal de confirmación explícita) para que nadie la marque por error pensando que es igual que *"Solo yo"*.

### Reflexión importante sobre la opción 4 (*"Anonimizar al cerrar"*)
- En la práctica, **el 95 % de los docentes recelosos quedan totalmente tranquilos con la opción "Solo yo"** (porque ven su propio feedback para mejorar sus clases sabiendo que nadie más puede verlo).
- Aun así, **ofrecer la opción 4 ("Anonimizar al cerrar / No conservar ficha nominal") es un gran escudo legal y sindical**, porque implementa de facto el **derecho de supresión/oposición (Arts. 17 y 21 RGPD)** en un clic: nadie puede acusar a la herramienta de obligarle a mantener un perfil de rendimiento docente.

---

## 3.1. Comparativa Práctica: Qué cambia exactamente (Antes vs. Después) y Ajuste en la Matriz

Tras refinar el equilibrio entre utilidad departamental y seguridad jurídica, este es el impacto real por rol y vista:

### A. El propio Profesor (Autoevaluación e Historial)
- **No pierde NADA.** Incluso dejando la opción por defecto (**`Solo yo`**), consulta el **100 % de sus propios resultados**: todas sus encuestas del curso actual, desglose de los 13 ítems, `NOTA`, `Nota PR`, participación, **comentarios abiertos privados** y **todo su historial detallado 2015–2026** módulo a módulo.
- La única excepción es si el propio profesor ejecuta voluntariamente el Nivel 0 (**`Anonimizar al cerrar`**), ya que implica borrar expresamente su ficha nominal al cierre.

### B. Jefatura de Departamento (Matriz, Resumen e Histórico)
| Vista | Antes (Actual) | Después (Con ajuste de Matriz sin `PROF`) |
| :--- | :--- | :--- |
| **Matriz del curso actual (`TAB 1`)** | Muestra todos los módulos/ítems + fila `PROF` (iniciales) y tooltip con nombre del profesor. | **Se mantiene COMPLETA al 100 %** (todos los grupos, módulos, `NOTA`, `Nota PR`, `Resp.`, `Part.` y los 13 ítems), **pero se elimina la fila `PROF` (iniciales) y cualquier tooltip/drilldown con nombre del profesor** (salvo si el profesor activó compartir con Jefatura). En una captura solo figuran notas de asignaturas/módulos, nunca identidades docentes. |
| **Histórico → Departamento y Ciclos** | Evolución 2015–2026 completa (`DPTO`, `DAM`, `DAW`, `SMR`, `IFC`) y cuadro comparativo por curso/ciclo. | **Sin cambios (100 % completa).** |
| **Histórico → Por Módulo** | Evolución 2015–2026 de cada módulo (`DAW2 · DWES`, etc.) + tooltip/tarjetas con `profesorNombre`. | **Evolución del módulo 100 % completa**, eliminando el `profesorNombre` de tooltips (`SurveyHistoryPanel.jsx:1011`) y tarjetas inferiores (`:1119`) para dejarla 100 % despersonalizada por asignatura. |
| **Resumen e Histórico → Por Profesor (Nominal)** | Muestra a todos los docentes activos y ex-docentes (2015–2026) con nombre, correo y nota. | Muestra **únicamente** a los docentes en activo que hayan marcado **"Jefatura de Departamento"** (o *"Jefatura de Estudios"*). Los que estén en **"Solo yo"** no aparecen en la tabla nominal y los **ex-docentes** quedan anonimizados. |
| **Comentarios abiertos** | UI decía "solo profesor", pero `firestore.rules` permitía leer a `isManager()`. | **100 % bloqueados en reglas y servidor** salvo para el propio profesor evaluado. |

> **Nota sobre la Matriz sin iniciales:** Quitar la fila `PROF`, las siglas y los tooltips nominales convierte la Matriz en un **Cuadro de Calidad por Módulo** (equivalente a las tablas de resultados por asignatura de la Memoria Anual). Si en el futuro el departamento acordara en acta otro nivel de visibilidad, como los datos nominales siguen cifrados en Cloud EducaMadrid, no se pierde información.

---

## 4. Qué hacer con el Histórico 2015–2026 (y ex-profesores)

El histórico heredado de hojas de cálculo (2015–2026) es el punto más delicado si permanece nominal en Firebase. Plan recomendado:

1. **Migrar `encuesta_historicos` de Firestore → Cloud EducaMadrid (`AES-256-GCM`)** y vaciar/bloquear la colección en Firestore.
2. **Separar docentes en activo vs. ex-docentes:**
   - **Docentes actualmente en el centro:** pueden consultar su propio histórico (bajo su control de visibilidad).
   - **Ex-docentes (profesores que ya causaron baja en el IES):**
     - **Anonimizar en producción** su nombre, correo y siglas → sustituir por `Docente histórico #01`, `#02`... (o integrarlos directamente solo en las medias de Departamento, Ciclo y Módulo sin listado nominal).
     - Sus notas **no se pierden** en las gráficas de evolución histórica del Departamento, Ciclos ni Módulos.
     - Si el departamento desea conservar el Excel histórico original como archivo administrativo interno, debe guardarse **fuera de la app web** (en el archivo documental privado de Jefatura en Cloud EducaMadrid, sujeto a las normas de archivo del centro).
3. **Política de conservación a futuro (Art. 5.1.e RGPD):**
   - Al causar baja un docente en el centro (o al cumplirse el plazo que apruebe el departamento, p. ej. 4–5 cursos), sus registros nominales se anonimizan automáticamente en la aplicación, preservando las series agregadas de departamento/ciclo.

---

## 5. Botón *"Política de privacidad"* (Escudo Informativo Anti-Capturas)

Añadir un enlace/botón discreto y siempre visible (`Política de privacidad y RGPD` con icono de escudo) junto a la cabecera de:
- **Encuestas de Departamento** (gráficas, métricas e histórico).
- **Encuestas del Profesor** (resultados, histórico y selector de visibilidad).
- **Portal del Alumnado** (ya existe `PrivacyCryptoModal.jsx`; mantener alineado).

### Contenido clave que debe mostrar el modal docente (Art. 13 RGPD)
1. **Finalidad estrictamente pedagógica:** herramienta interna de mejora continua del departamento, **nunca** con fines sancionadores, disciplinarios ni de clasificación pública entre docentes.
2. **Soberanía y ubicación de los datos:**
   - Los datos sensibles (censo hasheado de alumnado y desgloses nominales docentes) se almacenan **cifrados (`AES-256-GCM`) en Cloud EducaMadrid**, infraestructura oficial de la Consejería de Educación de la Comunidad de Madrid.
   - En los servicios auxiliares de la aplicación (`europe-southwest1`, Madrid) solo se conservan datos estadísticos agregados/anónimos y tokens efímeros purgados automáticamente. **Sin analítica externa, sin cookies publicitarias y sin uso para entrenamiento de IA.**
3. **Control total del profesorado:**
   - Privacidad por defecto (**"Solo yo"**).
   - Selector visible y revocable en cualquier momento (`Solo yo` / `Jefatura de Dpto.` / `Jefatura de Estudios` / `Anonimizar al cerrar`).
   - **Comentarios abiertos 100 % privados:** solo accesibles técnicamente por el profesor evaluado.
4. **Anonimato criptográfico del alumnado:** verificación con doble sal `HMAC-SHA256`, cero cuentas de alumnos en servicios externos y destrucción de hashes al cierre de cada encuesta.
5. **Plazos de conservación y derechos (Arts. 15–22 RGPD):**
   - Censo de alumnado: purga automática al fin de curso.
   - Ex-docentes: anonimización automática preservando solo agregados de departamento/ciclo.
   - Canal de consulta y ejercicio de derechos: Jefatura de Departamento, Dirección del IES y DPD de la Consejería de Educación (`protecciondatos.educacion@madrid.org`).

---

## 6. Claves de Cloud EducaMadrid y Recuperación ante Desastres (Respuesta Técnica)

> **Pregunta clave:** *"En la carpeta de Cloud EducaMadrid no estoy guardando ninguna contraseña. Si se borra todo el deploy, ¿se puede recuperar el acceso o debo guardar alguna contraseña?"*

### Estado real actual
Actualmente las **4 claves** residen exclusivamente en **Google Cloud / Firebase Secret Manager** (proyecto `edutrack-803e0`):
1. `CLOUD_EDUCA_WEBDAV_TOKEN` — Token del enlace compartido en Cloud EducaMadrid.
2. `CLOUD_EDUCA_WEBDAV_PASSWORD` — Contraseña de ese enlace WebDAV.
3. `CENSO_HMAC_PEPPER` — Pimienta aleatoria (256 bits) para los hashes `HMAC-SHA256` del censo.
4. `CENSO_AES_KEY` — Clave de cifrado simétrico `AES-256-GCM` (64 caracteres hexadecimales) con la que están cifrados los `.enc.json`.

### Qué ocurre en cada escenario
- **Si solo se borra/redespliega Hosting o Cloud Functions:** **NO se pierde nada.** Secret Manager es un servicio independiente del deploy; los secretos siguen intactos en el proyecto `edutrack-803e0`.
- **Si se borra el proyecto Firebase completo, pierdes acceso a la cuenta de Google, o migras al servidor del IES sin exportar antes las claves:**
  - Los archivos `.enc.json` de Cloud EducaMadrid **NO se pueden descifrar sin `CENSO_AES_KEY`** (`AES-256-GCM` es criptográficamente irreversible sin la clave).
  - Para el censo de alumnado el impacto sería mínimo (se reimporta desde Moodle en minutos).
  - **Para el histórico docente cifrado, perder la clave AES equivaldría a perder el acceso a esos archivos.**

### Protocolo obligatorio de custodia de claves (antes de mover el histórico a Cloud EducaMadrid)
1. **Exportar y guardar copia offline de los 4 secretos** (en tu gestor de contraseñas cifrado —p. ej. KeePassXC / Bitwarden— y, si se usa a nivel departamental, una copia en sobre/USB cifrado custodiado por Jefatura de Departamento; **jamás** en Git, código fuente ni Firestore):
   ```powershell
   firebase functions:secrets:access CENSO_AES_KEY
   firebase functions:secrets:access CENSO_HMAC_PEPPER
   firebase functions:secrets:access CLOUD_EDUCA_WEBDAV_TOKEN
   firebase functions:secrets:access CLOUD_EDUCA_WEBDAV_PASSWORD
   ```
2. **Separar la clave AES del histórico (recomendado):** opcionalmente usar `DOCENTES_AES_KEY` independiente de `CENSO_AES_KEY`, y guardarla en el mismo respaldo cifrado.
3. **Botón de exportación/backup JSON:** incluir una acción para que cada profesor pueda exportar su propio histórico y Jefatura el agregado del departamento, de modo que nunca dependáis de una única infraestructura.

---

## 7. Hoja de Ruta Técnica (Para Ejecutar Cuando Des Luz Verde)

Orden recomendado antes de volver a desplegar en producción:

1. **Custodia de secretos:** exportar y guardar las 4 claves de Secret Manager en lugar seguro offline.
2. **Endurecer `firestore.rules`:**
   - `encuesta_comentarios_privados`: lectura **exclusiva** para `resource.data.profesorId == request.auth.uid` (retirar `|| isManager()`).
   - Acotar `isManager()` por `iesId` y `departamento` en las colecciones de encuestas.
   - Bloquear acceso cliente a `encuesta_historicos` cuando se migre a Cloud EducaMadrid.
3. **Backend de privacidad docente en Cloud Functions + Cloud EducaMadrid:**
   - Almacenar preferencias de visibilidad por docente (`nivel`: `anon_close` | `private` | `dept` | `studies`, por defecto `private`).
   - Migrar el histórico nominal a Cloud EducaMadrid (`AES-256-GCM`) anonimizando ex-docentes; mantener en Firestore solo agregados anónimos de Departamento, Ciclos y Módulos (respetando anonimato de módulos unipersonales).
   - Implementar la lógica de anonimización al cierre para docentes en nivel `anon_close`.
4. **Frontend:**
   - Selector *"¿Con quién comparto esta información?"* en la vista de Encuestas del Profesor (con confirmación explícita para la opción irreversible de anonimización al cierre).
   - Botón/modal **"Política de privacidad y RGPD"** junto a todas las secciones de estadísticas (profesor y departamento).
5. **Paso institucional (en paralelo):** presentar `docs/PROPUESTA_REUNION_DEPARTAMENTO.md` en la próxima reunión de departamento y recoger el acuerdo en acta.
