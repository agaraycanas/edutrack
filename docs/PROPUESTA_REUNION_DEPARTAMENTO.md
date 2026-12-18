# Propuesta para Reunión de Departamento — Encuestas de Calidad Docente (EduTrack)

> **Asunto:** Marco de uso, privacidad y garantías RGPD para las encuestas internas de valoración y seguimiento de calidad del Departamento.  
> **Finalidad:** Informar al claustro del departamento, consensuar el nivel de privacidad/visibilidad y dejar constancia en acta (y, en su caso, en la PGA / Memoria anual del Departamento).

---

## 1. Objetivo de la herramienta

El departamento realiza periódicamente encuestas de satisfacción del alumnado sobre el desarrollo de los módulos como instrumento interno de **autoevaluación y mejora de la calidad docente** (elaboración de la memoria anual, detección temprana de incidencias en grupos/módulos y seguimiento evolutivo de los ciclos formativos).

La aplicación **EduTrack** digitaliza este proceso para:
- Facilitar la recogida anónima de respuestas del alumnado sin papeleo ni hojas de cálculo manuales.
- Ofrecer a cada docente feedback ágil y ordenado sobre sus propios módulos y su evolución personal.
- Generar estadísticas agregadas del departamento y de cada ciclo formativo (`DAM`, `DAW`, `SMR`, `IFC`) para la Memoria Anual.

> **Principio fundamental:** Esta herramienta tiene **finalidad estrictamente pedagógica y de mejora continua**. En ningún caso tiene finalidad sancionadora, disciplinaria ni de elaboración de rankings públicos entre compañeros.

---

## 2. Garantías de Privacidad y Cumplimiento Normativo (RGPD / LOPDGDD / Comunidad de Madrid)

El diseño de EduTrack sigue los principios de **minimización de datos** y **privacidad desde el diseño y por defecto** (Arts. 5 y 25 RGPD), alineado con las directrices de la Delegación de Protección de Datos (DPD) de la Consejería de Educación de la Comunidad de Madrid:

### A. Protección del alumnado (Anonimato criptográfico real)
- **Sin cuentas externas ni nombres en claro:** el alumnado no se registra en plataformas externas ni se guardan listados nominales en claro en nubes de terceros.
- **Almacenamiento en infraestructura oficial CAM:** el censo de verificación reside en **Cloud EducaMadrid**, exclusivamente mediante códigos criptográficos irreversibles (`HMAC-SHA256`) y cifrado en reposo (`AES-256-GCM`).
- **Voto 100 % disociado y purga automática:** durante la encuesta solo se controla que cada alumno vote una única vez por módulo, sin vínculo alguno con sus respuestas. Al cerrarse la encuesta se destruyen automáticamente todos los identificadores temporales de participación. Al finalizar el curso académico se purga el censo anual.

### B. Protección del profesorado (Control individual y privacidad por defecto)
- **Comentarios abiertos estrictamente privados:** las respuestas de texto libre del alumnado son accesibles **únicamente por el profesor evaluado**. Nadie más (ni Jefatura de Departamento, ni Dirección, ni soporte técnico) tiene acceso a los comentarios abiertos.
- **Almacenamiento soberano de datos nominales:** los desgloses nominales de encuestas docentes se custodian cifrados (`AES-256-GCM`) en **Cloud EducaMadrid** (infraestructura oficial de la Consejería de Educación), nunca expuestos en bases de datos públicas ni utilizados para analítica externa, publicidad o entrenamiento de IA.
- **Control individual de visibilidad (*"¿Con quién comparto mis resultados?"*):** cada docente decide en todo momento quién puede consultar sus medias numéricas individuales entre 4 niveles:
  1. **Solo yo *(opción por defecto)*:** autoevaluación estrictamente privada. Sus respuestas contribuyen únicamente a las medias agregadas anónimas del Departamento y del Ciclo (sin posibilidad de identificar al docente en módulos unipersonales).
  2. **Yo + Jefatura de Departamento:** comparte sus medias numéricas con la Jefatura de Departamento a efectos de coordinación pedagógica y memoria anual (comentarios abiertos siguen siendo privados).
  3. **Yo + Jefatura de Departamento y Jefatura de Estudios:** comparte sus medias numéricas también con Dirección/Jefatura de Estudios (comentarios abiertos siguen siendo privados).
  4. **Anonimizar al cerrar *(solo medias agregadas)*:** opción de máxima privacidad (equivalente a ejercicio directo de supresión/oposición). Al cerrarse la campaña se eliminan sus comentarios y cualquier vínculo nominal, conservando únicamente el aporte anónimo a la estadística agregada del departamento y del ciclo.
- **Cambio revocable:** los niveles 1, 2 y 3 pueden modificarse por el docente en cualquier momento con efecto inmediato.

### C. Política sobre el histórico y plazo de conservación
- **Docentes en activo:** pueden consultar su propia evolución histórica bajo el nivel de privacidad que elijan.
- **Docentes que causan baja en el centro / histórico de años anteriores:** sus registros nominales se anonimizan (eliminando nombre, correo y siglas), conservándose únicamente los indicadores agregados históricos de Departamento, Ciclos y Módulos para mantener la serie comparativa de calidad del departamento.

### D. Transparencia continua
- En todas las vistas de encuestas y estadísticas (tanto del alumnado como del profesorado) figura un acceso permanente a la **Política de privacidad y RGPD**, detallando el funcionamiento técnico, la ubicación de los datos y los canales de ejercicio de derechos ante la Dirección del centro y la DPD de la Consejería de Educación (`protecciondatos.educacion@madrid.org`).

---

## 3. Puntos a Acordar en la Reunión de Departamento

Se someten a valoración y aprobación del departamento los siguientes acuerdos para su inclusión en acta:

1. **Aprobación del instrumento:** ratificar el uso de las encuestas internas de calidad docente del departamento con finalidad exclusivamente pedagógica y de mejora continua (a incluir en la PGA / Memoria anual).
2. **Privacidad por defecto:** confirmar el modelo de privacidad por defecto (**"Solo yo"**), garantizando que los comentarios abiertos son en todo caso privados del docente evaluado y que cada profesor puede ampliar voluntariamente la compartición de sus medias numéricas con Jefatura de Departamento / Estudios o solicitar la anonimización al cierre.
3. **Anonimización de histórico de ex-docentes:** aprobar que los registros históricos correspondientes a profesorado que ya no pertenece al centro se conserven exclusivamente de forma anonimizada para las series estadísticas agregadas del departamento, ciclos y módulos.
4. **Comunicación a Dirección:** trasladar este resumen al Equipo Directivo del centro para su conocimiento y alineación con las políticas de protección de datos del IES (y futura migración al servidor propio del centro / EducaMadrid).

---

*Propuesta preparada para debate y aprobación en reunión de departamento — Curso académico actual.*
