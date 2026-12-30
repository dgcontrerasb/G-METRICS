import { formatFavoriteSpread } from './math/pickPricing';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { MatchFixture, MatchAnalysis, NBAMatchFixture, NBAAnalysis } from '../types';
import { buildBasketballPicks } from './basketballTopics';
import { buildMatchPicks, hasStarted } from './soccerTopics';

export interface ExportItem {
  fixture: MatchFixture;
  analysis: MatchAnalysis;
}

export interface NBAExportItem {
  fixture: NBAMatchFixture;
  analysis: NBAAnalysis;
}

const NOT_SAVED = 'Sin pronóstico guardado';

/** Las mismas cifras que muestra la app. Con el partido empezado solo salen las guardadas antes. */
function soccerCells({ fixture, analysis }: ExportItem) {
  const data = buildMatchPicks(fixture, analysis);
  if (!data) return { chances: ['—', '—', '—'], favorite: '—', score: '—', goals: '—', btts: '—', over25: '—', pick: NOT_SAVED };
  const [home, draw, away] = data.topics.win.options.map((o) => o.prob);
  const both = data.list[data.list.length - 1];
  const likely = hasStarted(fixture) ? undefined : analysis.dixonColes.mostLikelyScores[0];
  return {
    chances: [home, draw, away].map((p) => `${p}%`),
    favorite: home >= away + 8 ? fixture.homeTeam.name : away >= home + 8 ? fixture.awayTeam.name : 'Parejo',
    score: likely ? `${likely.score} (${likely.probability}%)` : '—',
    goals: data.expectedGoals.toFixed(1),
    btts: `${both.label === 'Ambos equipos marcan' ? 'Sí' : 'No'} (${both.prob}%)`,
    over25: `${data.topics.goals.options[1].prob}%`,
    pick: data.picks.rec.label
  };
}

function basketballCells({ fixture, analysis }: NBAExportItem) {
  const data = buildBasketballPicks(fixture, analysis);
  const [home, away] = data ? data.chances.map((p) => `${p}%`) : ['—', '—'];
  // Ritmo, ventaja y cuartos no se guardan: después de empezar no se muestran.
  const before = fixture.status === 'SCHEDULED';
  const quarter = (key: string) => {
    const q = before && analysis.quarterProjections.find((x) => x.quarter === key);
    return q ? { score: `${q.projectedHome}-${q.projectedAway}`, line: q.overLine } : null;
  };
  return {
    home,
    away,
    total: data ? String(data.trial?.pts.expected ?? data.score[0] + data.score[1]) : NOT_SAVED,
    line: data?.trial ? String(data.trial.pts.line) : '—',
    pace: before ? String(analysis.expectedPace) : '—',
    spread: before ? formatFavoriteSpread(analysis.fairSpread, fixture.homeTeam.shortName, fixture.awayTeam.shortName) : '—',
    quarters: ['Q1', 'Q2', 'Q3', 'Q4'].map(quarter)
  };
}

// 1. Export to Excel (.csv with UTF-8 BOM for Microsoft Excel & Google Sheets)
export function exportToExcel(items: ExportItem[], fileNamePrefix = 'Pronosticos_Futbol'): void {
  if (!items || items.length === 0) return;

  const headers = [
    'Fecha',
    'Hora (Colombia - COT)',
    'Liga',
    'Equipo Local',
    'Equipo Visitante',
    'Prob. Local (%)',
    'Prob. Empate (%)',
    'Prob. Visitante (%)',
    'Favorito',
    'Marcador Probable',
    'xG Total',
    'Ambos Marcan',
    'Mas de 2.5 Goles (%)',
    'Veredicto / Pronostico',
    'Fuentes de datos',
    'Validación marcador Football-Data'
  ];

  const rows = items.map((item) => {
    const { fixture } = item;
    const cells = soccerCells(item);

    return [
      `"${fixture.date}"`,
      `"${fixture.time}"`,
      `"${fixture.league.name}"`,
      `"${fixture.homeTeam.name}"`,
      `"${fixture.awayTeam.name}"`,
      ...cells.chances,
      `"${cells.favorite}"`,
      `"${cells.score}"`,
      cells.goals,
      `"${cells.btts}"`,
      cells.over25,
      `"${cells.pick}"`,
      `"${(fixture.sourceProviders || []).join(' + ') || 'No especificada'}"`,
      `"${fixture.footballDataCrossCheck
        ? `${fixture.footballDataCrossCheck.matchesPrimary ? 'Coincide' : 'DISCREPA'} (${fixture.footballDataCrossCheck.homeScore}-${fixture.footballDataCrossCheck.awayScore})`
        : 'Sin cruce Football-Data'}"`
    ].join(';');
  });

  const legalFooterRow = `"AVISO LEGAL (+18): Reporte estadistico e informativo generado por G METRICS. No somos casa de apuestas ni garantizamos resultados; cada decision o jugada es responsabilidad exclusiva del usuario."`;

  // UTF-8 BOM (\uFEFF) ensures Excel opens with proper accents and character encoding
  const csvContent = '\uFEFF' + [headers.join(';'), ...rows, '', legalFooterRow].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const dateStr = new Date().toISOString().split('T')[0];

  link.setAttribute('href', url);
  link.setAttribute('download', `${fileNamePrefix}_${dateStr}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// 2. Export to PDF (Clean, professional, styled sports prediction report)
export function exportToPDF(items: ExportItem[], title = 'Reporte de Pronósticos - Partidos Próximos'): void {
  if (!items || items.length === 0) return;

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: 'a4'
  });

  const nowStr = new Date().toLocaleDateString('es-ES', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });

  // Title Banner
  doc.setFillColor(15, 23, 42); // Navy background
  doc.rect(0, 0, 842, 60, 'F');

  doc.setTextColor(6, 182, 212); // Cyan accent
  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text('G METRICS · Pronósticos', 30, 32);

  doc.setTextColor(241, 245, 249);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'normal');
  doc.text(`· ${title}`, 265, 32);

  doc.setTextColor(148, 163, 184);
  doc.setFontSize(9);
  doc.text(`Generado el ${nowStr} · Total de partidos analizados: ${items.length}`, 30, 48);

  const tableHead = [
    ['Fecha/Hora (Colombia)', 'Liga', 'Partido (Local vs Visita)', '1 (Local)', 'X (Empate)', '2 (Visita)', 'Marcador', 'Ambos Marcan', 'Pronóstico Recomendado']
  ];

  const tableBody = items.map((item) => {
    const { fixture } = item;
    const cells = soccerCells(item);

    return [
      `${fixture.date}\n${fixture.time}`,
      fixture.league.name,
      `${fixture.homeTeam.name}\nvs\n${fixture.awayTeam.name}`,
      ...cells.chances,
      cells.score.replace(' (', '\n('),
      cells.btts,
      cells.pick
    ];
  });

  autoTable(doc, {
    head: tableHead,
    body: tableBody,
    startY: 75,
    margin: { left: 30, right: 30, bottom: 45 },
    theme: 'grid',
    styles: {
      fontSize: 8,
      cellPadding: 6,
      valign: 'middle',
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.5
    },
    headStyles: {
      fillColor: [8, 145, 178], // Cyan-600
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      halign: 'center'
    },
    columnStyles: {
      0: { cellWidth: 65, halign: 'center' },
      1: { cellWidth: 95 },
      2: { cellWidth: 150, fontStyle: 'bold' },
      3: { cellWidth: 50, halign: 'center', textColor: [5, 150, 105], fontStyle: 'bold' },
      4: { cellWidth: 50, halign: 'center' },
      5: { cellWidth: 50, halign: 'center', textColor: [37, 99, 235], fontStyle: 'bold' },
      6: { cellWidth: 65, halign: 'center', fontStyle: 'bold' },
      7: { cellWidth: 70, halign: 'center' },
      8: { cellWidth: 180, fontStyle: 'bold', textColor: [15, 23, 42] }
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    },
    didDrawPage: (data) => {
      const pageHeight = doc.internal.pageSize.height || doc.internal.pageSize.getHeight();
      doc.setFontSize(7.5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(100, 116, 139);
      doc.text(
        'AVISO LEGAL (+18): Herramienta de análisis estadístico orientativo. G METRICS no es casa de apuestas ni garantiza resultados futuros; cada decisión es responsabilidad exclusiva del usuario.',
        data.settings.margin.left,
        pageHeight - 20
      );
    }
  });

  const dateStr = new Date().toISOString().split('T')[0];
  doc.save(`Pronosticos_G_METRICS_${dateStr}.pdf`);
}

// 3. Export NBA to Excel (.csv)
export function exportNBAToExcel(items: NBAExportItem[], fileNamePrefix = 'Pronosticos_NBA'): void {
  if (!items || items.length === 0) return;

  const headers = [
    'Fecha',
    'Hora (Colombia - COT)',
    'Conferencia',
    'Equipo Local',
    'Equipo Visitante',
    'Estado / Marcador',
    'Prob. Local (%)',
    'Prob. Visitante (%)',
    'Puntos Proyectados Totales',
    'Linea Over/Under',
    'Pace (Posesiones)',
    'Handicap (Spread)',
    '1Q Proyectado',
    '2Q Proyectado',
    '3Q Proyectado',
    '4Q Proyectado'
  ];

  const rows = items.map((item) => {
    const { fixture } = item;
    const cells = basketballCells(item);
    const isLive = fixture.status === 'IN_PLAY';
    const statusText = isLive && fixture.currentScore
      ? `EN VIVO (${fixture.currentScore.home}-${fixture.currentScore.away} ${fixture.livePeriod})`
      : fixture.status === 'FINISHED' && fixture.currentScore
      ? `FINAL (${fixture.currentScore.home}-${fixture.currentScore.away})`
      : 'PROGRAMADO';

    return [
      `"${fixture.date}"`,
      `"${fixture.time}"`,
      `"${fixture.homeTeam.conference} vs ${fixture.awayTeam.conference}"`,
      `"${fixture.homeTeam.name}"`,
      `"${fixture.awayTeam.name}"`,
      `"${statusText}"`,
      cells.home,
      cells.away,
      cells.total,
      cells.line,
      cells.pace,
      `"${cells.spread}"`,
      ...cells.quarters.map((q) => `"${q ? `${q.score} (O/U ${q.line})` : '—'}"`)
    ].join(';');
  });

  const legalFooterRow = `"AVISO LEGAL (+18): Reporte estadistico e informativo generado por G METRICS. No somos casa de apuestas ni garantizamos resultados; cada decision o jugada es responsabilidad exclusiva del usuario."`;

  const csvContent = '\uFEFF' + [headers.join(';'), ...rows, '', legalFooterRow].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const dateStr = new Date().toISOString().split('T')[0];

  link.setAttribute('href', url);
  link.setAttribute('download', `${fileNamePrefix}_${dateStr}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// 4. Export NBA to PDF
export function exportNBAToPDF(items: NBAExportItem[], title = 'Reporte de Pronósticos NBA'): void {
  if (!items || items.length === 0) return;

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: 'a4'
  });

  const nowStr = new Date().toLocaleDateString('es-ES', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });

  // Title Banner
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 842, 60, 'F');

  doc.setTextColor(245, 158, 11); // Amber
  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text('G METRICS · NBA', 30, 32);

  doc.setTextColor(241, 245, 249);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'normal');
  doc.text(`· ${title}`, 225, 32);

  doc.setTextColor(148, 163, 184);
  doc.setFontSize(9);
  doc.text(`Generado el ${nowStr} · Total de partidos NBA: ${items.length}`, 30, 48);

  const tableHead = [
    ['Hora (COL)', 'Partido (Local vs Visita)', 'Prob. Local', 'Prob. Visita', 'Total Pts', 'Ritmo', 'Spread', '1Q Proy']
  ];

  const tableBody = items.map((item) => {
    const { fixture } = item;
    const cells = basketballCells(item);

    return [
      `${fixture.time}`,
      `${fixture.homeTeam.name}\nvs\n${fixture.awayTeam.name}`,
      cells.home,
      cells.away,
      cells.total === NOT_SAVED ? NOT_SAVED : `${cells.total} pts${cells.line === '—' ? '' : `\n(O/U ${cells.line})`}`,
      cells.pace,
      cells.spread,
      cells.quarters[0]?.score ?? '—'
    ];
  });

  autoTable(doc, {
    head: tableHead,
    body: tableBody,
    startY: 75,
    margin: { left: 30, right: 30, bottom: 45 },
    theme: 'grid',
    styles: {
      fontSize: 8,
      cellPadding: 6,
      valign: 'middle',
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.5
    },
    headStyles: {
      fillColor: [217, 119, 6], // Amber-600
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      halign: 'center'
    },
    columnStyles: {
      0: { cellWidth: 60, halign: 'center' },
      1: { cellWidth: 325, fontStyle: 'bold' },
      2: { cellWidth: 60, halign: 'center', textColor: [5, 150, 105], fontStyle: 'bold' },
      3: { cellWidth: 60, halign: 'center', textColor: [37, 99, 235], fontStyle: 'bold' },
      4: { cellWidth: 80, halign: 'center', fontStyle: 'bold' },
      5: { cellWidth: 55, halign: 'center' },
      6: { cellWidth: 55, halign: 'center' },
      7: { cellWidth: 85, halign: 'center' }
    },
    alternateRowStyles: {
      fillColor: [254, 252, 232]
    },
    didDrawPage: (data) => {
      const pageHeight = doc.internal.pageSize.height || doc.internal.pageSize.getHeight();
      doc.setFontSize(7.5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(100, 116, 139);
      doc.text(
        'AVISO LEGAL (+18): Herramienta de análisis estadístico orientativo. G METRICS no es casa de apuestas ni garantiza resultados futuros; cada decisión es responsabilidad exclusiva del usuario.',
        data.settings.margin.left,
        pageHeight - 20
      );
    }
  });

  const dateStr = new Date().toISOString().split('T')[0];
  doc.save(`Pronosticos_NBA_G_METRICS_${dateStr}.pdf`);
}
