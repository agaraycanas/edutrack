import { formatScore, formatPercent, formatParticipationRatio } from './surveyMetrics';

const escapeHtml = (value = '') =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const LIGHT_CYCLE_COLORS = {
  DAM: { bg: '#fed7aa', text: '#7c2d12' },
  DAW: { bg: '#bfdbfe', text: '#1e3a8a' },
  IFC: { bg: '#fef08a', text: '#713f12' },
  SMR: { bg: '#bbf7d0', text: '#14532d' },
  DEFAULT: { bg: '#e0e7ff', text: '#312e81' }
};

const getLightCycleStyle = (ciclo = '') =>
  LIGHT_CYCLE_COLORS[String(ciclo || '').toUpperCase()] || LIGHT_CYCLE_COLORS.DEFAULT;

const getLightHeatmapStyle = (score) => {
  if (score === null || score === undefined || Number.isNaN(score)) {
    return { bg: '#f8fafc', text: '#94a3b8' };
  }
  if (score >= 8.5) return { bg: '#86efac', text: '#14532d' };
  if (score >= 7.0) return { bg: '#dcfce7', text: '#166534' };
  if (score >= 5.5) return { bg: '#dbeafe', text: '#1e3a8a' };
  if (score >= 4.0) return { bg: '#fef3c7', text: '#92400e' };
  return { bg: '#fecaca', text: '#991b1b' };
};

const avgOf = (arr) => {
  const valid = arr.filter((v) => v !== null && v !== undefined && !Number.isNaN(v));
  if (valid.length === 0) return null;
  return valid.reduce((a, b) => a + b, 0) / valid.length;
};

/**
 * Construye el modelo tabular estructurado del informe, compartido entre:
 * - Vista previa HTML y pegado de tabla editable en Google Docs (con anchos explícitos)
 * - Generación de imagen PNG de alta resolución (1 página A4 apaisada)
 */
export const buildSurveyReportModel = ({
  academicYearLabel = '',
  department = '',
  viewTitle = 'FINAL',
  template,
  analytics,
  viewData,
  mode = 'blocks',
  onlyWithData = false
}) => {
  const sections = template?.sections || [];
  const allQuestions = sections.flatMap((s) =>
    (s.questions || []).map((q) => ({ ...q, sectionId: s.id, sectionShortTitle: s.shortTitle }))
  );

  const filteredCourses = (analytics.courseGroups || [])
    .map((cg) => {
      const groups = cg.groups
        .map((grp) => {
          const cols = onlyWithData
            ? grp.columns.filter((c) => {
                const m = viewData.metricsByImp[c.imparticionId];
                return m && (m.participantes > 0 || m.nota !== null);
              })
            : grp.columns;
          return { ...grp, columns: cols };
        })
        .filter((grp) => grp.columns.length > 0);
      return { ...cg, groups };
    })
    .filter((cg) => cg.groups.length > 0);

  const visibleCols = filteredCourses.flatMap((cg) =>
    cg.groups.flatMap((g) => g.columns)
  );

  const respGlobalText = formatParticipationRatio(
    viewData.totalRespuestas,
    viewData.totalAlumnosGlobal
  );
  const partGlobalText = formatPercent(viewData.participacionGlobal);
  const mediaGlobalText = formatScore(viewData.mediaGlobal);

  const title = `APÉNDICE III: Métricas de calidad del departamento${department ? ` — ${department}` : ''}`;
  const subtitleLine1 = `${academicYearLabel ? `Curso: ${academicYearLabel}  |  ` : ''}Evaluación: ${viewTitle}  |  Escala 0–10`;
  const subtitleLine2 = `Calificación final media (por módulos): ${mediaGlobalText} puntos  ·  Participación: ${respGlobalText} (${partGlobalText})`;

  const getSectionScore = (metrics, section) => {
    const vals = (section.questions || []).map((q) => metrics?.itemScores?.[q.id]);
    return avgOf(vals);
  };

  let colWeights = [];
  const headerRows = [];
  const bodyRows = [];

  if (mode === 'items') {
    colWeights = [
      1.3, // Grupo
      1.1, // Mód.
      0.9, // Prof.
      1.0, // Resp.
      0.9, // Part.
      1.0, // NOTA
      1.0, // PR
      ...allQuestions.map(() => 0.95),
      1.0, // M. Grp
      1.35 // M. Cur
    ];

    headerRows.push([
      { text: 'Grupo', rowSpan: 2, bg: '#1e293b', textColor: '#ffffff', bold: true },
      { text: 'Mód.', rowSpan: 2, bg: '#1e293b', textColor: '#ffffff', bold: true },
      { text: 'Prof.', rowSpan: 2, bg: '#1e293b', textColor: '#ffffff', bold: true },
      { text: 'Resp.', rowSpan: 2, bg: '#1e293b', textColor: '#ffffff', bold: true },
      { text: 'Part.', rowSpan: 2, bg: '#1e293b', textColor: '#ffffff', bold: true },
      { text: 'NOTA', rowSpan: 2, bg: '#0f172a', textColor: '#ffffff', bold: true },
      { text: 'PR', rowSpan: 2, bg: '#1e3a8a', textColor: '#ffffff', bold: true },
      ...sections.map((s) => ({
        text: s.shortTitle,
        colSpan: (s.questions || []).length,
        bg: '#334155',
        textColor: '#ffffff',
        bold: true
      })),
      { text: 'M.Grp', rowSpan: 2, bg: '#1e293b', textColor: '#ffffff', bold: true },
      { text: 'M.Cur', rowSpan: 2, bg: '#312e81', textColor: '#ffffff', bold: true }
    ]);

    headerRows.push(
      allQuestions.map((q) => ({
        text: q.shortLabel,
        bg: '#475569',
        textColor: '#f8fafc',
        bold: true
      }))
    );

    filteredCourses.forEach((cg) => {
      const courseRowCount = cg.groups.reduce((acc, g) => acc + g.columns.length, 0);
      const courseVal = viewData.mediaCurso[cg.cursoKey];
      const courseHeat = getLightHeatmapStyle(courseVal);
      let isFirstInCourse = true;

      cg.groups.forEach((grp) => {
        const cs = getLightCycleStyle(grp.parsed?.ciclo);
        const grpVal = viewData.mediaGrupo[grp.grupoNombre];
        const grpHeat = getLightHeatmapStyle(grpVal);

        grp.columns.forEach((col, cIdx) => {
          const m = viewData.metricsByImp[col.imparticionId];
          const notaHeat = getLightHeatmapStyle(m?.nota);
          const prHeat = getLightHeatmapStyle(m?.notaPr);
          const row = [];

          if (cIdx === 0) {
            row.push({
              text: grp.grupoNombre,
              rowSpan: grp.columns.length,
              bg: cs.bg,
              textColor: cs.text,
              bold: true
            });
          }

          row.push(
            { text: col.asignaturaSigla, bg: '#f8fafc', textColor: '#0f172a', bold: true },
            { text: col.profesorSiglas, bg: '#ffffff', textColor: '#334155' },
            { text: formatParticipationRatio(m?.participantes, m?.totalAlumnos), bg: '#ffffff', textColor: '#475569' },
            { text: formatPercent(m?.participacion), bg: '#ffffff', textColor: '#475569' },
            { text: formatScore(m?.nota), bg: notaHeat.bg, textColor: notaHeat.text, bold: true },
            { text: formatScore(m?.notaPr), bg: prHeat.bg, textColor: prHeat.text, bold: true }
          );

          allQuestions.forEach((q) => {
            const val = m?.itemScores?.[q.id];
            const h = getLightHeatmapStyle(val);
            row.push({ text: formatScore(val), bg: h.bg, textColor: h.text });
          });

          if (cIdx === 0) {
            row.push({
              text: formatScore(grpVal),
              rowSpan: grp.columns.length,
              bg: grpHeat.bg,
              textColor: grpHeat.text,
              bold: true
            });
          }
          if (isFirstInCourse) {
            row.push({
              text: `${cg.cursoKey}: ${formatScore(courseVal)}`,
              rowSpan: courseRowCount,
              bg: courseHeat.bg,
              textColor: courseHeat.text,
              bold: true
            });
            isFirstInCourse = false;
          }

          bodyRows.push(row);
        });
      });
    });

    if (bodyRows.length > 0) {
      const globalNotaPr = avgOf(visibleCols.map((c) => viewData.metricsByImp[c.imparticionId]?.notaPr));
      const gNotaH = getLightHeatmapStyle(viewData.mediaGlobal);
      const gPrH = getLightHeatmapStyle(globalNotaPr);
      bodyRows.push([
        { text: 'MEDIA GLOBAL', colSpan: 3, bg: '#1e293b', textColor: '#ffffff', bold: true, align: 'right' },
        { text: respGlobalText, bg: '#e2e8f0', textColor: '#0f172a', bold: true },
        { text: partGlobalText, bg: '#e2e8f0', textColor: '#0f172a', bold: true },
        { text: mediaGlobalText, bg: gNotaH.bg, textColor: gNotaH.text, bold: true },
        { text: formatScore(globalNotaPr), bg: gPrH.bg, textColor: gPrH.text, bold: true },
        ...allQuestions.map((q) => {
          const v = avgOf(visibleCols.map((c) => viewData.metricsByImp[c.imparticionId]?.itemScores?.[q.id]));
          const h = getLightHeatmapStyle(v);
          return { text: formatScore(v), bg: h.bg, textColor: h.text, bold: true };
        }),
        { text: mediaGlobalText, colSpan: 2, bg: '#1e293b', textColor: '#ffffff', bold: true }
      ]);
    }
  } else if (mode === 'groups') {
    colWeights = [
      1.5, // Grupo
      1.2, // Mód. eval.
      1.2, // Resp.
      1.0, // Part.
      1.1, // NOTA
      1.1, // Nota PR
      ...sections.map(() => 1.15),
      1.6 // Media Curso
    ];

    headerRows.push([
      { text: 'Grupo', bg: '#1e293b', textColor: '#ffffff', bold: true },
      { text: 'Mód. eval.', bg: '#1e293b', textColor: '#ffffff', bold: true },
      { text: 'Resp.', bg: '#1e293b', textColor: '#ffffff', bold: true },
      { text: 'Part.', bg: '#1e293b', textColor: '#ffffff', bold: true },
      { text: 'NOTA', bg: '#0f172a', textColor: '#ffffff', bold: true },
      { text: 'Nota PR', bg: '#1e3a8a', textColor: '#ffffff', bold: true },
      ...sections.map((s) => ({
        text: s.shortTitle,
        bg: '#334155',
        textColor: '#ffffff',
        bold: true
      })),
      { text: 'Media Curso', bg: '#312e81', textColor: '#ffffff', bold: true }
    ]);

    filteredCourses.forEach((cg) => {
      const courseVal = viewData.mediaCurso[cg.cursoKey];
      const courseHeat = getLightHeatmapStyle(courseVal);

      cg.groups.forEach((grp, gIdx) => {
        const cs = getLightCycleStyle(grp.parsed?.ciclo);
        const grpMetrics = grp.columns.map((c) => viewData.metricsByImp[c.imparticionId]);
        const evaluatedCount = grpMetrics.filter((m) => m && m.nota !== null).length;
        const sumResp = grpMetrics.reduce((acc, m) => acc + (m?.participantes || 0), 0);
        const sumAlu = grpMetrics.reduce((acc, m) => acc + (m?.totalAlumnos || 0), 0);
        const avgPart = avgOf(grpMetrics.map((m) => m?.participacion));
        const grpNota = viewData.mediaGrupo[grp.grupoNombre];
        const grpPr = avgOf(grpMetrics.map((m) => m?.notaPr));

        const notaHeat = getLightHeatmapStyle(grpNota);
        const prHeat = getLightHeatmapStyle(grpPr);

        const row = [
          { text: grp.grupoNombre, bg: cs.bg, textColor: cs.text, bold: true },
          { text: `${evaluatedCount}/${grp.columns.length}`, bg: '#ffffff', textColor: '#334155' },
          { text: formatParticipationRatio(sumResp, sumAlu), bg: '#ffffff', textColor: '#475569' },
          { text: formatPercent(avgPart), bg: '#ffffff', textColor: '#475569' },
          { text: formatScore(grpNota), bg: notaHeat.bg, textColor: notaHeat.text, bold: true },
          { text: formatScore(grpPr), bg: prHeat.bg, textColor: prHeat.text, bold: true },
          ...sections.map((s) => {
            const v = avgOf(grpMetrics.map((m) => getSectionScore(m, s)));
            const h = getLightHeatmapStyle(v);
            return { text: formatScore(v), bg: h.bg, textColor: h.text };
          })
        ];

        if (gIdx === 0) {
          row.push({
            text: `${cg.cursoKey}: ${formatScore(courseVal)}`,
            rowSpan: cg.groups.length,
            bg: courseHeat.bg,
            textColor: courseHeat.text,
            bold: true
          });
        }

        bodyRows.push(row);
      });
    });

    if (bodyRows.length > 0) {
      const globalNotaPr = avgOf(visibleCols.map((c) => viewData.metricsByImp[c.imparticionId]?.notaPr));
      const evaluatedTotal = visibleCols.filter((c) => viewData.metricsByImp[c.imparticionId]?.nota !== null).length;
      const gNotaH = getLightHeatmapStyle(viewData.mediaGlobal);
      const gPrH = getLightHeatmapStyle(globalNotaPr);

      bodyRows.push([
        { text: 'TOTAL / MEDIA', bg: '#1e293b', textColor: '#ffffff', bold: true },
        { text: `${evaluatedTotal}/${visibleCols.length}`, bg: '#e2e8f0', textColor: '#0f172a', bold: true },
        { text: respGlobalText, bg: '#e2e8f0', textColor: '#0f172a', bold: true },
        { text: partGlobalText, bg: '#e2e8f0', textColor: '#0f172a', bold: true },
        { text: mediaGlobalText, bg: gNotaH.bg, textColor: gNotaH.text, bold: true },
        { text: formatScore(globalNotaPr), bg: gPrH.bg, textColor: gPrH.text, bold: true },
        ...sections.map((s) => {
          const v = avgOf(visibleCols.map((c) => getSectionScore(viewData.metricsByImp[c.imparticionId], s)));
          const h = getLightHeatmapStyle(v);
          return { text: formatScore(v), bg: h.bg, textColor: h.text, bold: true };
        }),
        { text: mediaGlobalText, bg: '#1e293b', textColor: '#ffffff', bold: true }
      ]);
    }
  } else {
    // Modo 'blocks' (Condensado por módulos + 4 bloques)
    colWeights = [
      1.35, // Grupo
      1.15, // Mód.
      0.95, // Prof.
      1.1, // Resp.
      0.95, // Part.
      1.05, // NOTA
      1.1, // Nota PR
      ...sections.map(() => 1.15),
      1.15, // M. Grupo
      1.55 // M. Curso
    ];

    headerRows.push([
      { text: 'Grupo', bg: '#1e293b', textColor: '#ffffff', bold: true },
      { text: 'Mód.', bg: '#1e293b', textColor: '#ffffff', bold: true },
      { text: 'Prof.', bg: '#1e293b', textColor: '#ffffff', bold: true },
      { text: 'Resp.', bg: '#1e293b', textColor: '#ffffff', bold: true },
      { text: 'Part.', bg: '#1e293b', textColor: '#ffffff', bold: true },
      { text: 'NOTA', bg: '#0f172a', textColor: '#ffffff', bold: true },
      { text: 'Nota PR', bg: '#1e3a8a', textColor: '#ffffff', bold: true },
      ...sections.map((s) => ({
        text: s.shortTitle,
        bg: '#334155',
        textColor: '#ffffff',
        bold: true
      })),
      { text: 'M. Grupo', bg: '#1e293b', textColor: '#ffffff', bold: true },
      { text: 'M. Curso', bg: '#312e81', textColor: '#ffffff', bold: true }
    ]);

    filteredCourses.forEach((cg) => {
      const courseRowCount = cg.groups.reduce((acc, g) => acc + g.columns.length, 0);
      const courseVal = viewData.mediaCurso[cg.cursoKey];
      const courseHeat = getLightHeatmapStyle(courseVal);
      let isFirstInCourse = true;

      cg.groups.forEach((grp) => {
        const cs = getLightCycleStyle(grp.parsed?.ciclo);
        const grpVal = viewData.mediaGrupo[grp.grupoNombre];
        const grpHeat = getLightHeatmapStyle(grpVal);

        grp.columns.forEach((col, cIdx) => {
          const m = viewData.metricsByImp[col.imparticionId];
          const notaHeat = getLightHeatmapStyle(m?.nota);
          const prHeat = getLightHeatmapStyle(m?.notaPr);
          const row = [];

          if (cIdx === 0) {
            row.push({
              text: grp.grupoNombre,
              rowSpan: grp.columns.length,
              bg: cs.bg,
              textColor: cs.text,
              bold: true
            });
          }

          row.push(
            { text: col.asignaturaSigla, bg: '#f8fafc', textColor: '#0f172a', bold: true },
            { text: col.profesorSiglas, bg: '#ffffff', textColor: '#334155' },
            { text: formatParticipationRatio(m?.participantes, m?.totalAlumnos), bg: '#ffffff', textColor: '#475569' },
            { text: formatPercent(m?.participacion), bg: '#ffffff', textColor: '#475569' },
            { text: formatScore(m?.nota), bg: notaHeat.bg, textColor: notaHeat.text, bold: true },
            { text: formatScore(m?.notaPr), bg: prHeat.bg, textColor: prHeat.text, bold: true },
            ...sections.map((s) => {
              const val = getSectionScore(m, s);
              const h = getLightHeatmapStyle(val);
              return { text: formatScore(val), bg: h.bg, textColor: h.text };
            })
          );

          if (cIdx === 0) {
            row.push({
              text: formatScore(grpVal),
              rowSpan: grp.columns.length,
              bg: grpHeat.bg,
              textColor: grpHeat.text,
              bold: true
            });
          }
          if (isFirstInCourse) {
            row.push({
              text: `${cg.cursoKey}: ${formatScore(courseVal)}`,
              rowSpan: courseRowCount,
              bg: courseHeat.bg,
              textColor: courseHeat.text,
              bold: true
            });
            isFirstInCourse = false;
          }

          bodyRows.push(row);
        });
      });
    });

    if (bodyRows.length > 0) {
      const globalNotaPr = avgOf(visibleCols.map((c) => viewData.metricsByImp[c.imparticionId]?.notaPr));
      const gNotaH = getLightHeatmapStyle(viewData.mediaGlobal);
      const gPrH = getLightHeatmapStyle(globalNotaPr);

      bodyRows.push([
        { text: 'MEDIA GLOBAL', colSpan: 3, bg: '#1e293b', textColor: '#ffffff', bold: true, align: 'right' },
        { text: respGlobalText, bg: '#e2e8f0', textColor: '#0f172a', bold: true },
        { text: partGlobalText, bg: '#e2e8f0', textColor: '#0f172a', bold: true },
        { text: mediaGlobalText, bg: gNotaH.bg, textColor: gNotaH.text, bold: true },
        { text: formatScore(globalNotaPr), bg: gPrH.bg, textColor: gPrH.text, bold: true },
        ...sections.map((s) => {
          const v = avgOf(visibleCols.map((c) => getSectionScore(viewData.metricsByImp[c.imparticionId], s)));
          const h = getLightHeatmapStyle(v);
          return { text: formatScore(v), bg: h.bg, textColor: h.text, bold: true };
        }),
        { text: mediaGlobalText, colSpan: 2, bg: '#1e293b', textColor: '#ffffff', bold: true }
      ]);
    }
  }

  return {
    title,
    subtitleLine1,
    subtitleLine2,
    colWeights,
    headerRows,
    bodyRows,
    mode
  };
};

/**
 * Renderiza el modelo a HTML compatible con Google Docs (anchos explícitos en colgroup/px y
 * spans internos con color/tamaño para que Docs no parta palabras ni pierda contraste).
 */
export const buildSurveyReportContent = (params) => {
  const model = buildSurveyReportModel(params);
  const { title, subtitleLine1, subtitleLine2, colWeights, headerRows, bodyRows, mode } = model;

  const totalTablePx = 940;
  const totalWeight = colWeights.reduce((a, b) => a + b, 0) || 1;
  const colWidthsPx = colWeights.map((w) => Math.max(30, Math.round((w / totalWeight) * totalTablePx)));

  const rowCount = bodyRows.length;
  const fontPt =
    mode === 'items'
      ? rowCount > 35
        ? '6pt'
        : '6.5pt'
      : mode === 'groups'
      ? '8.5pt'
      : rowCount > 35
      ? '7pt'
      : '7.5pt';

  const pad = mode === 'groups' ? '4px 5px' : rowCount > 30 ? '1px 3px' : '2px 4px';
  const colgroupHtml = `<colgroup>${colWidthsPx.map((w) => `<col style="width:${w}px;" width="${w}" />`).join('')}</colgroup>`;

  const renderRow = (cells, tag = 'td') => {
    const tds = cells
      .map((cell) => {
        const rs = cell.rowSpan > 1 ? ` rowspan="${cell.rowSpan}"` : '';
        const cs = cell.colSpan > 1 ? ` colspan="${cell.colSpan}"` : '';
        const align = cell.align || 'center';
        const weight = cell.bold ? 'bold' : 'normal';
        return `<${tag}${rs}${cs} style="border:1px solid #cbd5e1;padding:${pad};background-color:${cell.bg};text-align:${align};vertical-align:middle;"><span style="font-family:Arial,Helvetica,sans-serif;font-size:${fontPt};font-weight:${weight};color:${cell.textColor};white-space:nowrap;">${escapeHtml(cell.text)}</span></${tag}>`;
      })
      .join('');
    return `<tr>${tds}</tr>`;
  };

  const tableHtml =
    bodyRows.length === 0
      ? `<p style="font-family:Arial,Helvetica,sans-serif;font-size:9pt;color:#64748b;">No hay módulos con datos para los filtros seleccionados.</p>`
      : `<table width="${totalTablePx}" cellspacing="0" cellpadding="2" style="width:${totalTablePx}px;border-collapse:collapse;table-layout:fixed;background-color:#ffffff;">${colgroupHtml}<thead>${headerRows.map((r) => renderRow(r, 'th')).join('')}</thead><tbody>${bodyRows.map((r) => renderRow(r, 'td')).join('')}</tbody></table>`;

  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;background-color:#ffffff;">
      <p style="margin:0 0 3px 0;"><span style="font-family:Arial,Helvetica,sans-serif;font-size:12pt;font-weight:bold;color:#0f172a;">${escapeHtml(title)}</span></p>
      <p style="margin:0 0 6px 0;line-height:1.3;"><span style="font-family:Arial,Helvetica,sans-serif;font-size:8pt;color:#334155;">${escapeHtml(subtitleLine1)}<br/>${escapeHtml(subtitleLine2)}</span></p>
      ${tableHtml}
    </div>
  `;

  const plainLines = [
    title,
    subtitleLine1,
    subtitleLine2,
    '',
    ...headerRows.map((r) => r.map((c) => c.text).join('\t')),
    ...bodyRows.map((r) => r.map((c) => c.text).join('\t'))
  ];

  return {
    model,
    html,
    plainText: plainLines.join('\n'),
    rowCount
  };
};

/**
 * Renderiza el informe en una imagen PNG de alta resolución (proporción A4 apaisada)
 * lista para pegar en Google Docs con Ctrl+V en una única página sin descuadres.
 */
export const renderReportToPngBlob = (model) =>
  new Promise((resolve, reject) => {
    try {
      const { title, subtitleLine1, subtitleLine2, colWeights, headerRows, bodyRows, mode } = model;
      const numCols = colWeights.length;
      const allRows = [...headerRows, ...bodyRows];
      const numRows = allRows.length;

      // Dimensiones A4 apaisado en alta resolución (2400 x 1697 aprox. ~215 DPI)
      const canvasWidth = 2400;
      const marginX = 56;
      const marginY = 44;
      const headerBlockH = 108;
      const tableW = canvasWidth - marginX * 2;

      const maxRowH = mode === 'groups' ? 54 : 38;
      const minRowH = 22;
      const targetMaxTableH = 1697 - marginY * 2 - headerBlockH;
      const rowH =
        numRows > 0
          ? Math.max(minRowH, Math.min(maxRowH, Math.floor(targetMaxTableH / numRows)))
          : 36;
      const headerRowH = Math.max(rowH + 6, mode === 'items' ? 32 : 40);

      const headerTotalH = headerRows.length * headerRowH;
      const bodyTotalH = bodyRows.length * rowH;
      const tableH = headerTotalH + bodyTotalH;
      const canvasHeight = Math.max(480, marginY * 2 + headerBlockH + tableH);

      const canvas = document.createElement('canvas');
      canvas.width = canvasWidth;
      canvas.height = canvasHeight;
      const ctx = canvas.getContext('2d');

      // Fondo blanco
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvasWidth, canvasHeight);

      // Cabecera textual
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 34px Arial, Helvetica, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(title, marginX, marginY);

      ctx.fillStyle = '#334155';
      ctx.font = '22px Arial, Helvetica, sans-serif';
      ctx.fillText(subtitleLine1, marginX, marginY + 44);
      ctx.font = 'bold 22px Arial, Helvetica, sans-serif';
      ctx.fillText(subtitleLine2, marginX, marginY + 72);

      if (bodyRows.length === 0) {
        ctx.fillStyle = '#64748b';
        ctx.font = '24px Arial, Helvetica, sans-serif';
        ctx.fillText('No hay módulos con datos para los filtros seleccionados.', marginX, marginY + headerBlockH + 20);
      } else {
        // Calcular anchos exactos de columnas
        const totalWeight = colWeights.reduce((a, b) => a + b, 0) || 1;
        const colWidths = colWeights.map((w) => (w / totalWeight) * tableW);
        const colX = [marginX];
        for (let i = 0; i < numCols; i++) {
          colX.push(colX[i] + colWidths[i]);
        }

        // Posiciones Y de cada fila
        const rowY = [marginY + headerBlockH];
        for (let r = 0; r < numRows; r++) {
          const h = r < headerRows.length ? headerRowH : rowH;
          rowY.push(rowY[r] + h);
        }

        // Matriz de ocupación para resolver rowSpan y colSpan
        const occupied = Array.from({ length: numRows }, () => Array(numCols).fill(false));

        const baseFontSize =
          mode === 'items'
            ? Math.max(13, Math.min(18, Math.floor(rowH * 0.56)))
            : mode === 'groups'
            ? 21
            : Math.max(15, Math.min(20, Math.floor(rowH * 0.58)));

        for (let r = 0; r < numRows; r++) {
          const rowCells = allRows[r];
          let c = 0;
          for (const cell of rowCells) {
            while (c < numCols && occupied[r][c]) c++;
            if (c >= numCols) break;

            const cs = cell.colSpan || 1;
            const rs = cell.rowSpan || 1;

            for (let rr = r; rr < Math.min(numRows, r + rs); rr++) {
              for (let cc = c; cc < Math.min(numCols, c + cs); cc++) {
                occupied[rr][cc] = true;
              }
            }

            const x = colX[c];
            const y = rowY[r];
            const w = colX[Math.min(numCols, c + cs)] - x;
            const h = rowY[Math.min(numRows, r + rs)] - y;

            // Fondo de celda
            ctx.fillStyle = cell.bg || '#ffffff';
            ctx.fillRect(x, y, w, h);

            // Borde de celda
            ctx.strokeStyle = '#cbd5e1';
            ctx.lineWidth = 1.5;
            ctx.strokeRect(x, y, w, h);

            // Texto ajustado para no desbordar el ancho de celda
            const text = String(cell.text ?? '');
            const isHeader = r < headerRows.length;
            let fSize = isHeader ? Math.max(13, baseFontSize - (mode === 'items' ? 1 : 0)) : baseFontSize;
            const weight = cell.bold ? 'bold ' : '';

            ctx.font = `${weight}${fSize}px Arial, Helvetica, sans-serif`;
            const maxTextW = Math.max(10, w - 10);
            while (fSize > 10 && ctx.measureText(text).width > maxTextW) {
              fSize -= 1;
              ctx.font = `${weight}${fSize}px Arial, Helvetica, sans-serif`;
            }

            ctx.fillStyle = cell.textColor || '#0f172a';
            ctx.textBaseline = 'middle';
            if (cell.align === 'right') {
              ctx.textAlign = 'right';
              ctx.fillText(text, x + w - 10, y + h / 2);
            } else if (cell.align === 'left') {
              ctx.textAlign = 'left';
              ctx.fillText(text, x + 10, y + h / 2);
            } else {
              ctx.textAlign = 'center';
              ctx.fillText(text, x + w / 2, y + h / 2);
            }

            c += cs;
          }
        }
      }

      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('No se pudo generar la imagen PNG del informe.'));
      }, 'image/png');
    } catch (err) {
      reject(err);
    }
  });

/**
 * Copia una imagen PNG al portapapeles (pega perfecto en 1 página en Google Docs con Ctrl+V).
 */
export const copyImageBlobToClipboard = async (blob) => {
  if (!navigator.clipboard?.write || typeof window.ClipboardItem === 'undefined') {
    throw new Error('Tu navegador no permite copiar imágenes directamente al portapapeles.');
  }
  await navigator.clipboard.write([
    new window.ClipboardItem({ 'image/png': blob })
  ]);
};

/**
 * Descarga un Blob PNG como archivo.
 */
export const downloadBlobFile = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/**
 * Copia contenido HTML rico al portapapeles (compatible con pegar tabla editable en Google Docs).
 */
export const copyRichHtmlToClipboard = async (html, plainText = '') => {
  if (navigator.clipboard?.write && typeof window.ClipboardItem !== 'undefined') {
    const htmlBlob = new Blob([html], { type: 'text/html' });
    const textBlob = new Blob([plainText || html.replace(/<[^>]+>/g, ' ')], {
      type: 'text/plain'
    });
    await navigator.clipboard.write([
      new window.ClipboardItem({
        'text/html': htmlBlob,
        'text/plain': textBlob
      })
    ]);
    return;
  }

  const container = document.createElement('div');
  container.innerHTML = html;
  container.style.position = 'fixed';
  container.style.left = '-99999px';
  container.style.top = '0';
  container.style.background = '#ffffff';
  container.setAttribute('contenteditable', 'true');
  document.body.appendChild(container);

  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(container);
  selection.removeAllRanges();
  selection.addRange(range);

  try {
    document.execCommand('copy');
  } finally {
    selection.removeAllRanges();
    document.body.removeChild(container);
  }
};

/**
 * Abre una ventana de impresión configurada en A4 apaisado con colores exactos.
 */
export const printSurveyReportLandscape = (html, title = 'Informe de Métricas de Calidad') => {
  const win = window.open('', '_blank', 'width=1180,height=800');
  if (!win) return false;

  win.document.open();
  win.document.write(`<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(title)}</title>
    <style>
      @page { size: A4 landscape; margin: 8mm; }
      html, body {
        margin: 0;
        padding: 0;
        background: #ffffff;
        color: #0f172a;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      body { padding: 6mm; }
      table { width: 100% !important; }
      @media print {
        body { padding: 0; }
      }
    </style>
  </head>
  <body>
    ${html}
    <script>
      window.onload = function() {
        setTimeout(function() { window.print(); }, 150);
      };
    </script>
  </body>
</html>`);
  win.document.close();
  return true;
};
