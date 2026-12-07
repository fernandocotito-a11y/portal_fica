/* ============================================================================
   afpnetExporterService.js — Exportador AFP Net (formato carga masiva)
   ----------------------------------------------------------------------------
   Genera un Excel (.xlsx) SIN encabezados, compatible con la plantilla AFP Net.

   Columnas (orden):
   1  Secuencia
   2  CUSPP
   3  Tipo doc (0 DNI,1 CE,2 Carnet Militar/Policial,3 Libreta Adolescente,4 Pasaporte,5 Inexistente/Afilia,6 PTP)
   4  Número de documento (texto)
   5  Apellido paterno
   6  Apellido materno
   7  Nombres
   8  Relación Laboral (S/N)
   9  Inicio RL (S/N)
   10 Cese RL (S/N)
   11 Excepción de aportar (vacío/L/U/J/I/P/O)
   12 Remuneración asegurable
   13 Aporte voluntario afiliado con fin previsional
   14 Aporte voluntario afiliado sin fin previsional
   15 Aporte voluntario empleador
   16 Tipo de trabajo (N/C/M/P)
   17 AFP (vacío, referencial)
   ========================================================================== */

import { num, round2, sanitizeText } from './payrollUtils.js';
import { getAfpParams } from './payrollService.js';

function yyyymm(period) {
  return `${period.year}${String(period.month).padStart(2, '0')}`;
}

function docTypeCode(docType) {
  const t = String(docType || '').toUpperCase().trim();
  if (t === 'DNI' || t === '01' || t === '0') return 0;
  if (t === 'CE' || t === 'CARNET DE EXTRANJERIA' || t === 'CARNET DE EXTRANJERÍA' || t === '1') return 1;
  if (t === 'CARNET MILITAR Y POLICIAL' || t === '2') return 2;
  if (t === 'LIBRETA ADOLESCENTES TRABAJADOR' || t === '3') return 3;
  if (t === 'PASAPORTE' || t === 'PAS' || t === '4') return 4;
  if (t === 'INEXISTENTE/AFILIA' || t === '5') return 5;
  if (t === 'PTP' || t === 'PERMISO TEMPORAL DE PERMANENCIA' || t === '6') return 6;
  return 0;
}

function splitName(fullName) {
  const raw = sanitizeText(fullName || '').trim().replace(/\s+/g, ' ');
  if (!raw) return { paterno: '', materno: '', nombres: '' };
  if (raw.includes(',')) {
    const [apellidosRaw, nombresRaw] = raw.split(',').map((s) => s.trim()).filter(Boolean);
    const apParts = String(apellidosRaw || '').split(/\s+/).filter(Boolean);
    return {
      paterno: apParts[0] || '',
      materno: apParts.slice(1).join(' '),
      nombres: nombresRaw || '',
    };
  }
  const parts = raw.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return { paterno: parts[0], materno: '', nombres: '' };
  if (parts.length === 2) return { paterno: parts[0], materno: '', nombres: parts[1] };
  // Heurística: dos primeros tokens = apellidos, resto = nombres
  return {
    paterno: parts[0] || '',
    materno: parts[1] || '',
    nombres: parts.slice(2).join(' '),
  };
}

function inMonth(isoDate, year, month) {
  const s = String(isoDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return Number(s.slice(0, 4)) === Number(year) && Number(s.slice(5, 7)) === Number(month);
}

async function ensureXlsx() {
  if (typeof window !== 'undefined' && window.XLSX) return window.XLSX;
  await new Promise((resolve, reject) => {
    const script = document.createElement('script');
    try {
      script.src = new URL('../../vendor/xlsx.full.min.js', import.meta.url).href;
    } catch {
      script.src = './vendor/xlsx.full.min.js';
    }
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('No se pudo cargar la librería de Excel.'));
    document.head.appendChild(script);
  });
  if (!window.XLSX) throw new Error('No se pudo inicializar la librería de Excel.');
  return window.XLSX;
}

export const afpnetExporterService = {
  /**
   * Construye las filas AFP Net (sin encabezado).
   * @param {Array} rows [{ employee, calc }]
   * @param {Object} period { year, month }
   */
  build(rows, period) {
    const warnings = [];
    const data = [];
    let seq = 1;

    const afpRows = rows.filter(({ employee }) => employee.pensionType === 'AFP');

    afpRows.forEach(({ employee, calc }) => {
      if (!employee.cuspp) {
        warnings.push(`${employee.name}: sin CUSPP (referencial para AFP Net).`);
      }
      if (!employee.docNumber || String(employee.docNumber).length < 8) {
        warnings.push(`${employee.name}: número de documento incompleto.`);
      }

      const params = getAfpParams(period.year, period.month, employee.afp);
      const tope = params.remMaxAsegurable;
      let rem = num(calc?.remAsegurable || 0);
      if (tope > 0 && rem > tope) {
        warnings.push(`${employee.name}: remuneración ${rem} supera el tope SBS (${tope}); se ajustó al tope.`);
        rem = tope;
      }

      const inicioRL = inMonth(employee.startDate, period.year, period.month) ? 'S' : 'N';
      const ceseRL = inMonth(employee.cese, period.year, period.month) ? 'S' : 'N';
      const relacionLaboral = (employee.cese && !ceseRL && String(employee.cese).slice(0, 10) < `${period.year}-${String(period.month).padStart(2, '0')}-01`) ? 'N' : 'S';
      const name = splitName(employee.name);

      data.push([
        seq++, // 1 Secuencia
        String(employee.cuspp || '').trim(), // 2 CUSPP
        docTypeCode(employee.docType), // 3 Tipo documento
        String(employee.docNumber || '').trim(), // 4 Número documento
        name.paterno, // 5 Apellido paterno
        name.materno, // 6 Apellido materno
        name.nombres, // 7 Nombres
        relacionLaboral, // 8 Relación Laboral
        inicioRL, // 9 Inicio RL
        ceseRL, // 10 Cese RL
        '', // 11 Excepción de aportar
        round2(rem), // 12 Remuneración asegurable
        0, // 13 Aporte voluntario afiliado con fin previsional
        0, // 14 Aporte voluntario afiliado sin fin previsional
        0, // 15 Aporte voluntario empleador
        'N', // 16 Tipo de trabajo/rubro
        '', // 17 AFP (referencial, dejar en blanco)
      ]);
    });

    return { data, warnings, count: afpRows.length };
  },

  async download(rows, period, company) {
    const { data, warnings, count } = this.build(rows, period);
    if (!count) {
      return { warnings: ['No hay colaboradores afiliados a AFP en el período.'], count: 0 };
    }
    const XLSX = await ensureXlsx();
    const ws = XLSX.utils.aoa_to_sheet(data);

    // Formato: documento como texto, remuneración como número con 2 decimales.
    const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
    for (let r = range.s.r; r <= range.e.r; r += 1) {
      const docCell = ws[XLSX.utils.encode_cell({ r, c: 3 })]; // col D (nro doc)
      if (docCell) { docCell.t = 's'; docCell.v = String(docCell.v ?? ''); }
      const remCell = ws[XLSX.utils.encode_cell({ r, c: 11 })]; // col L (remuneración)
      if (remCell) { remCell.t = 'n'; remCell.z = '0.00'; remCell.v = Number(remCell.v || 0); }
      [12, 13, 14].forEach((c) => {
        const cell = ws[XLSX.utils.encode_cell({ r, c })];
        if (cell) { cell.t = 'n'; cell.z = '0'; cell.v = Number(cell.v || 0); }
      });
    }

    ws['!cols'] = [
      { wch: 6 }, { wch: 14 }, { wch: 6 }, { wch: 14 },
      { wch: 18 }, { wch: 18 }, { wch: 20 },
      { wch: 6 }, { wch: 6 }, { wch: 6 }, { wch: 6 },
      { wch: 14 }, { wch: 8 }, { wch: 8 }, { wch: 8 }, { wch: 6 }, { wch: 10 },
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'AFP Net');
    const ruc = String(company?.ruc || '').replace(/\D/g, '') || 'EMPRESA';
    const fileName = `AFPNET_${ruc}_${yyyymm(period)}.xlsx`;
    XLSX.writeFile(wb, fileName);
    return { warnings, count };
  },
};
