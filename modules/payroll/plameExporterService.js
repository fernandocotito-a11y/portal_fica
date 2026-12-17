/* ============================================================================
   plameExporterService.js — Exportación de la vista PLAME
   ----------------------------------------------------------------------------
   - Exporta la tabla PLAME a Excel/CSV para revisión.
   - Reutiliza sunatExporterService para archivos planos .jor/.rem.
   ========================================================================== */

import { sunatExporterService } from './sunatExporterService.js';
import { MESES } from './payrollConfig.js';

function n2(v) {
  const n = Number(v || 0);
  return Number.isFinite(n) ? Number(n.toFixed(2)) : 0;
}
function fmt(v) {
  const n = n2(v);
  return n === 0 ? '' : n.toFixed(2);
}

/** Nombre base sugerido para declaración / PDF SUNAT: DJ_PLAME_NOVIEMBRE_2026. */
export function plameFileBase(period) {
  const monthName = MESES[Number(period.month) - 1] || String(period.month);
  return `DJ_PLAME_${monthName.toUpperCase()}_${period.year}`;
}

const HEADERS = [
  'Tip. Doc.', 'Num. Doc.', 'Apellidos y Nombres',
  'Días Trab.', 'Días Permiso', 'Días Falta', 'Días Desc. Médico', 'Días Vacac.', 'Horas Ordin.',
  'Remun. Básico', 'Bonificación', 'Remun. Vacac.', 'Asig. Familiar', 'Gratif.', 'Bonif. Extra.', 'CTS',
  'CTS Trunca', 'CTS Pendiente', 'Vacaciones Pendientes', 'Vacaciones Truncas', 'Gratific. Pendientes', 'Gratific. Trunca', 'Bonificación Extraord.', 'Remunerac. Pendientes',
  'Adelanto', 'Otros Desc. No Deduc. Base Imp.', 'Sistema Nac. Pens.', 'Comisión AFP', 'Renta 5ta Categ.', 'Prima Seguro AFP', 'SPP Aportación Obligatoria',
  'Neto a Pagar', 'Total NETO', 'Aporte Empl.', 'Total ESSALUD',
];

function rowToArray(r) {
  return [
    r.docType || '', r.docNumber || '', r.name || '',
    r.diasTrab || 0, r.diasPermiso || 0, r.diasFalta || 0, r.diasDescMedico || 0, r.diasVacac || 0, r.horasOrdin || 0,
    n2(r.remunBasico), n2(r.bonificacion), n2(r.remunVacac), n2(r.asigFamiliar), n2(r.gratif), n2(r.bonifExtra), n2(r.cts),
    n2(r.ctsTrunca), n2(r.ctsPendiente), n2(r.vacPendientes), n2(r.vacTruncas), n2(r.gratifPendientes), n2(r.gratifTrunca), n2(r.bonificacionExtraord), n2(r.remunPendientes),
    n2(r.adelanto), n2(r.otrosDescNoDeduc), n2(r.snp), n2(r.comisionAfp), n2(r.renta5ta), n2(r.primaSeguroAfp), n2(r.sppObligatoria),
    n2(r.netoPagar), n2(r.totalNeto), n2(r.aporteEmpl), n2(r.totalEssalud),
  ];
}

function downloadBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function ensureXlsx() {
  if (typeof window !== 'undefined' && window.XLSX) return window.XLSX;
  await new Promise((resolve, reject) => {
    const script = document.createElement('script');
    try { script.src = new URL('../../vendor/xlsx.full.min.js', import.meta.url).href; }
    catch { script.src = './vendor/xlsx.full.min.js'; }
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('No se pudo cargar la librería de Excel.'));
    document.head.appendChild(script);
  });
  if (!window.XLSX) throw new Error('No se pudo inicializar la librería de Excel.');
  return window.XLSX;
}

export const plameExporterService = {
  exportCsv(rows, period) {
    const lines = [HEADERS.join(',')];
    rows.forEach((r) => {
      lines.push(rowToArray(r).map((v) => {
        const s = String(v ?? '');
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      }).join(','));
    });
    // Totals row
    const totals = this.totals(rows);
    lines.push(rowToArray(totals).map((v) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    }).join(','));
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    downloadBlob(`${plameFileBase(period)}.csv`, blob);
  },

  async exportXlsx(rows, period, options = {}) {
    const XLSX = await ensureXlsx();
    const aoa = [HEADERS, ...rows.map(rowToArray)];
    const totals = this.totals(rows);
    aoa.push(rowToArray(totals));
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    // numeric formatting for columns D onward (index 3+)
    const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
    for (let r = 1; r <= range.e.r; r += 1) {
      for (let c = 3; c <= range.e.c; c += 1) {
        const cell = ws[XLSX.utils.encode_cell({ r, c })];
        if (cell && typeof cell.v === 'number') { cell.t = 'n'; cell.z = '0.00'; }
      }
    }
    ws['!cols'] = HEADERS.map((h) => ({ wch: Math.max(10, h.length + 2) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'PLAME');
    const ruc = String(options.ruc || '').replace(/\D/g, '');
    const prefix = ruc ? `${ruc}_` : '';
    XLSX.writeFile(wb, `${prefix}${plameFileBase(period)}.xlsx`);
  },

  exportJorRem(sourceRows, period) {
    // sourceRows: [{employee, calc, attendance}] como espera sunatExporterService
    sunatExporterService.downloadJor(sourceRows, period);
    setTimeout(() => sunatExporterService.downloadRem(sourceRows, period), 400);
  },

  totals(rows) {
    const sum = (k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
    return {
      docType: '', docNumber: '', name: 'TOTALES',
      diasTrab: sum('diasTrab'), diasPermiso: sum('diasPermiso'), diasFalta: sum('diasFalta'), diasDescMedico: sum('diasDescMedico'), diasVacac: sum('diasVacac'), horasOrdin: sum('horasOrdin'),
      remunBasico: sum('remunBasico'), bonificacion: sum('bonificacion'), remunVacac: sum('remunVacac'), asigFamiliar: sum('asigFamiliar'), gratif: sum('gratif'), bonifExtra: sum('bonifExtra'), cts: sum('cts'),
      ctsTrunca: sum('ctsTrunca'), ctsPendiente: sum('ctsPendiente'), vacPendientes: sum('vacPendientes'), vacTruncas: sum('vacTruncas'), gratifPendientes: sum('gratifPendientes'), gratifTrunca: sum('gratifTrunca'), bonificacionExtraord: sum('bonificacionExtraord'), remunPendientes: sum('remunPendientes'),
      adelanto: sum('adelanto'), otrosDescNoDeduc: sum('otrosDescNoDeduc'), snp: sum('snp'), comisionAfp: sum('comisionAfp'), renta5ta: sum('renta5ta'), primaSeguroAfp: sum('primaSeguroAfp'), sppObligatoria: sum('sppObligatoria'),
      netoPagar: sum('netoPagar'), totalNeto: sum('totalNeto'), aporteEmpl: sum('aporteEmpl'), totalEssalud: sum('totalEssalud'),
    };
  },
};
