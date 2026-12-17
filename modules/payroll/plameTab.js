/* ============================================================================
   plameTab.js — Vista PLAME (declaración/revisión)
   ----------------------------------------------------------------------------
   Organiza la planilla del período según estructura PLAME de referencia:
   Identificación, Jornada Laboral, Ingresos, Liquidación, Descuentos, Totales.
   Incluye filtro/búsqueda, revisión rápida de inconsistencias y exportación.
   ========================================================================== */

import { payrollService, calcRow, inPeriod } from './payrollService.js';
import { getBaseSalary } from './salaryHistoryService.js';
import { attendanceService } from './attendanceService.js';
import { scheduleService, shiftMinutes } from './scheduleService.js';
import { liquidationService } from './liquidationService.js';
import { MESES } from './payrollConfig.js';
import { num, round2, isoWeekday } from './payrollUtils.js';
import { plameExporterService, plameFileBase } from './plameExporterService.js?v=plame-hours-files';
import { ICONS, escapeHtml, showToast } from '../../js/utils.js';
import { authService } from '../../services/authService.js';

const Y = new Date().getFullYear();
const YEARS = [Y - 2, Y - 1, Y, Y + 1];

function n2(v) {
  const n = Number(v || 0);
  return Number.isFinite(n) ? round2(n) : 0;
}
function fmt(v) {
  const n = n2(v);
  if (n === 0) return '<span class="text-muted">-</span>';
  return n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function fmtInt(v) {
  const n = Number(v || 0);
  if (!Number.isFinite(n) || n === 0) return '<span class="text-muted">-</span>';
  return String(Math.round(n * 100) / 100);
}

function countByType(records, type) {
  return records.filter((r) => r.type === type).length;
}

function plainHours(v) {
  const n = Number(v || 0);
  return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : '0';
}

/** Tardanza/salida anticipada: hasta 50 min se aproxima a 1 hora; luego horas completas. */
function tardinessHours(minutes) {
  const m = Math.max(0, num(minutes));
  if (!m) return 0;
  if (m <= 50) return 1;
  return Math.ceil(m / 60);
}

const ABSENCE_DAY_TYPES = ['falta', 'descanso_medico', 'vacaciones', 'licencia'];

/**
 * Horas ordinarias del mes:
 * - Parte del máximo de horas del mes según el horario vigente de cada día
 *   (solo días laborables, restando refrigerio y respetando excepciones).
 * - Descuenta días completos por falta, permiso, descanso médico o vacaciones.
 * - Descuenta tardanzas/salidas anticipadas aproximadas a horas completas.
 */
function calcOrdinaryHours(emp, year, month, recs, baseSalary) {
  const totalDays = new Date(year, month, 0).getDate();
  const mm = String(month).padStart(2, '0');
  const start = String(emp.startDate || '').slice(0, 10);
  const cese = String(emp.cese || '').slice(0, 10);
  const byDate = new Map();
  (recs || []).forEach((r) => {
    const d = String(r.date || '').slice(0, 10);
    if (!d) return;
    if (!byDate.has(d)) byDate.set(d, []);
    byDate.get(d).push(r);
  });

  let maxMinutes = 0;
  let ordinaryMinutes = 0;
  let deductedTardinessMinutes = 0;

  for (let day = 1; day <= totalDays; day += 1) {
    const iso = `${year}-${mm}-${String(day).padStart(2, '0')}`;
    if (start && iso < start) continue;
    if (cese && iso > cese) continue;

    const s = scheduleService.scheduleFor(iso);
    if (!s) continue;
    const workDays = Array.isArray(s.workDays) && s.workDays.length ? s.workDays : [1, 2, 3, 4, 5];
    if (!workDays.includes(isoWeekday(iso))) continue;

    const dayMinutes = Math.max(0, shiftMinutes(s.entry, s.exit) - num(s.breakMinutes));
    if (dayMinutes <= 0) continue;
    maxMinutes += dayMinutes;

    const dayRecs = byDate.get(iso) || [];
    if (dayRecs.some((r) => ABSENCE_DAY_TYPES.includes(r.type))) continue;

    const normalRecs = dayRecs.filter((r) => (r.type || 'normal') === 'normal');
    let lateMinutes = 0;
    normalRecs.forEach((r) => {
      const c = attendanceService.computeRecord(r, s, baseSalary);
      lateMinutes += Math.max(0, num(c.tardinessMinutes)) + Math.max(0, num(c.earlyMinutes));
    });

    let dayOrdinary = dayMinutes;
    if (lateMinutes > 0) {
      const applied = Math.min(dayMinutes, tardinessHours(lateMinutes) * 60);
      dayOrdinary -= applied;
      deductedTardinessMinutes += applied;
    }
    ordinaryMinutes += Math.max(0, dayOrdinary);
  }

  return {
    horasMax: Math.round(maxMinutes / 60),
    horasOrdin: Math.round(ordinaryMinutes / 60),
    tardanzasHoras: round2(deductedTardinessMinutes / 60),
  };
}

function liquidationForMonth(employeeId, year, month) {
  const list = liquidationService.list ? liquidationService.list() : [];
  const mm = String(month).padStart(2, '0');
  const prefix = `${year}-${mm}`;
  return list.find((l) => String(l.employeeId || '') === String(employeeId) && String(l.fechaCese || '').slice(0, 7) === prefix) || null;
}

function buildPlameRows(year, month) {
  const employees = payrollService.listEmployees().filter((e) => e.active !== false && inPeriod(e, year, month));
  return employees.map((emp) => {
    const baseSalary = getBaseSalary(emp, year, month);
    const calc = calcRow(emp, payrollService.deriveMonthInputs(emp, year, month), year, month);
    const att = attendanceService.summarize(emp.id, year, month, baseSalary);
    const recs = att.records || [];
    const diasPermiso = countByType(recs, 'licencia');
    const diasFalta = countByType(recs, 'falta');
    const diasDescMedico = countByType(recs, 'descanso_medico');
    const diasVacac = countByType(recs, 'vacaciones');
    const diasTrab = Number(calc?.days || 0);
    const ordinary = calcOrdinaryHours(emp, year, month, recs, baseSalary);
    const horasOrdin = ordinary.horasOrdin;

    const liq = liquidationForMonth(emp.id, year, month);
    const isAfp = emp.pensionType === 'AFP';
    const snp = isAfp ? 0 : n2(calc?.onp);
    const sppObligatoria = isAfp ? n2(calc?.afpFondo) : 0;
    const comisionAfp = isAfp ? n2(calc?.afpComision) : 0;
    const primaSeguroAfp = isAfp ? n2(calc?.afpSeguro) : 0;

    const row = {
      employee: emp,
      calc,
      attendance: att,
      docType: emp.docType || '',
      docNumber: emp.docNumber || '',
      name: emp.name || '',
      diasTrab,
      diasPermiso,
      diasFalta,
      diasDescMedico,
      diasVacac,
      horasOrdin,
      horasMax: ordinary.horasMax,
      tardanzasHoras: ordinary.tardanzasHoras,
      remunBasico: n2(calc?.basico),
      bonificacion: n2(calc?.bonificaciones),
      remunVacac: n2(calc?.vacaciones),
      asigFamiliar: n2(calc?.asigFamiliar),
      gratif: n2(calc?.gratificacionPagada),
      bonifExtra: 0,
      cts: 0,
      ctsTrunca: n2(liq?.cts?.monto),
      ctsPendiente: 0,
      vacPendientes: n2(liq?.vacaciones?.pendientes),
      vacTruncas: n2(liq?.vacaciones?.truncas),
      gratifPendientes: 0,
      gratifTrunca: n2(liq?.gratificacion?.monto),
      bonificacionExtraord: n2(liq?.gratificacion?.bonoExtra),
      remunPendientes: 0,
      adelanto: n2(calc?.prestamos),
      otrosDescNoDeduc: n2(calc?.tardanzas),
      snp,
      comisionAfp,
      renta5ta: n2(calc?.renta5ta),
      primaSeguroAfp,
      sppObligatoria,
      netoPagar: n2(calc?.neto),
      totalNeto: n2(calc?.netoTotal),
      aporteEmpl: n2(calc?.totalAportes),
      totalEssalud: n2(calc?.essalud),
    };
    row.issues = issuesFor(row);
    return row;
  });
}

function issuesFor(r) {
  const issues = [];
  if (r.netoPagar < 0) issues.push('Neto negativo');
  if (r.diasTrab < 0 || r.diasTrab > 31) issues.push('Días trabajados fuera de rango');
  const diasNovedad = r.diasPermiso + r.diasFalta + r.diasDescMedico + r.diasVacac;
  if (diasNovedad > 31) issues.push('Días de novedades desfasados');
  if (r.horasMax === 0) issues.push('Sin horario configurado en el período');
  if (r.horasOrdin < 0 || (r.horasMax > 0 && r.horasOrdin > r.horasMax + 0.01)) {
    issues.push('Horas ordinarias superan la jornada máxima del mes');
  }
  if (!r.docNumber) issues.push('Sin documento');
  if (!r.name) issues.push('Sin nombre');
  return issues;
}

export function renderPlameTab(root) {
  const now = new Date();
  let year = now.getFullYear();
  let month = now.getMonth() + 1;
  let search = '';

  root.innerHTML = `
    <div class="card">
      <div class="card__header">
        <div>
          <h3 class="card__title">PLAME</h3>
          <p class="card__subtitle">Revisión de planilla del período con estructura de declaración PLAME.</p>
        </div>
        <div style="display:flex;gap:var(--space-3);align-items:center;flex-wrap:wrap;">
          <select class="form-input" data-year style="max-width:110px;">${YEARS.map((y) => `<option value="${y}"${y === year ? ' selected' : ''}>${y}</option>`).join('')}</select>
          <select class="form-input" data-month style="max-width:150px;">${MESES.map((m, i) => `<option value="${i + 1}"${i + 1 === month ? ' selected' : ''}>${m}</option>`).join('')}</select>
          <span class="badge badge--gold" data-file-name title="Nombre sugerido para el PDF de SUNAT" style="font-family:ui-monospace,Consolas,monospace;letter-spacing:.02em;"></span>
          <button type="button" class="btn btn--sm" data-copy-file title="Copiar nombre sugerido">Copiar nombre</button>
        </div>
      </div>
      <div class="card__body">
        <div style="display:flex;gap:var(--space-3);flex-wrap:wrap;align-items:flex-end;margin-bottom:var(--space-4);">
          <div class="form-group" style="margin:0;min-width:260px;flex:1;">
            <label class="form-label">Buscar trabajador / documento</label>
            <input class="form-input" data-search placeholder="Nombre o N° documento" />
          </div>
          <button type="button" class="btn" data-export-csv>${ICONS.arrowRight} Exportar CSV</button>
          <button type="button" class="btn" data-export-xlsx>${ICONS.arrowRight} Exportar Excel</button>
          <button type="button" class="btn btn--primary" data-export-jorrem>${ICONS.arrowRight} Exportar PLAME .jor/.rem</button>
        </div>

        <div data-issues style="margin-bottom:var(--space-4);"></div>

        <div class="table-wrap">
          <table class="table table--payroll" style="min-width:3200px;">
            <thead>
              <tr class="table__group">
                <th colspan="3">Identificación</th>
                <th colspan="6">Jornada Laboral</th>
                <th colspan="7">Ingresos</th>
                <th colspan="8">Liquidación</th>
                <th colspan="7">Descuentos</th>
                <th colspan="4">Totales / Aportes</th>
              </tr>
              <tr>
                <th>Tip. Doc.</th><th>Num. Doc.</th><th>Apellidos y Nombres</th>
                <th>Días Trab.</th><th>Días Permiso</th><th>Días Falta</th><th>Días Desc. Médico</th><th>Días Vacac.</th><th>Horas Ordin.</th>
                <th>Remun. Básico</th><th>Bonificación</th><th>Remun. Vacac.</th><th>Asig. Familiar</th><th>Gratif.</th><th>Bonif. Extra.</th><th>CTS</th>
                <th>CTS Trunca</th><th>CTS Pendiente</th><th>Vacaciones Pendientes</th><th>Vacaciones Truncas</th><th>Gratific. Pendientes</th><th>Gratific. Trunca</th><th>Bonificación Extraord.</th><th>Remunerac. Pendientes</th>
                <th>Adelanto</th><th>Otros Desc. No Deduc. Base Imp.</th><th>Sistema Nac. Pens.</th><th>Comisión AFP</th><th>Renta 5ta Categ.</th><th>Prima Seguro AFP</th><th>SPP Aportación Obligatoria</th>
                <th>Neto a Pagar</th><th>Total NETO</th><th>Aporte Empl.</th><th>Total ESSALUD</th>
              </tr>
            </thead>
            <tbody data-tbody></tbody>
            <tfoot data-tfoot></tfoot>
          </table>
        </div>
        <p class="text-muted" style="font-size:var(--font-size-xs);margin-top:var(--space-3);">Montos en soles con 2 decimales. “-” indica valor cero/vacío. La liquidación se muestra cuando existe una liquidación registrada en el mes seleccionado. Horas ordinarias = máximo de horas del mes según el horario configurado (días laborables, menos refrigerio y excepciones), menos faltas, permisos, descanso médico, vacaciones y tardanzas/salidas anticipadas; las tardanzas se aproximan a horas completas (hasta 50 min = 1 h) y su descuento se muestra en “Otros Desc. No Deduc. Base Imp.”.</p>
      </div>
    </div>`;

  const yearSel = root.querySelector('[data-year]');
  const monthSel = root.querySelector('[data-month]');
  const searchI = root.querySelector('[data-search]');
  const tbody = root.querySelector('[data-tbody]');
  const tfoot = root.querySelector('[data-tfoot]');
  const issuesEl = root.querySelector('[data-issues]');
  const fileNameEl = root.querySelector('[data-file-name]');

  function updateFileName() {
    if (fileNameEl) fileNameEl.textContent = plameFileBase({ year, month });
  }
  function activeRuc() {
    const company = authService.activeCompany ? authService.activeCompany() : null;
    return String(company?.ruc || '').replace(/\D/g, '');
  }

  function getRows() {
    const all = buildPlameRows(year, month);
    const q = search.trim().toLowerCase();
    if (!q) return all;
    return all.filter((r) => `${r.name} ${r.docNumber} ${r.docType}`.toLowerCase().includes(q));
  }

  function renderIssues(rows) {
    const found = rows.flatMap((r) => r.issues.map((msg) => ({ name: r.name, doc: r.docNumber, msg })));
    if (!found.length) {
      issuesEl.innerHTML = `<div class="badge badge--success" style="display:inline-flex;"><span class="badge__dot"></span>Sin inconsistencias rápidas en las filas mostradas.</div>`;
      return;
    }
    issuesEl.innerHTML = `
      <div style="background:var(--color-cream);border:1px solid var(--color-border);border-radius:var(--radius-md);padding:var(--space-3);">
        <strong style="font-size:var(--font-size-sm);">Inconsistencias rápidas (${found.length})</strong>
        <ul style="margin:var(--space-2) 0 0;padding-left:18px;font-size:var(--font-size-sm);color:var(--color-warning);">
          ${found.slice(0, 12).map((i) => `<li>${escapeHtml(i.name || '—')} (${escapeHtml(i.doc || 's/doc')}): ${escapeHtml(i.msg)}</li>`).join('')}
          ${found.length > 12 ? `<li>… y ${found.length - 12} más.</li>` : ''}
        </ul>
      </div>`;
  }

  function render() {
    const rows = getRows();
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="35"><div class="empty-state"><span class="empty-state__icon">${ICONS.payroll}</span><div class="empty-state__title">Sin colaboradores para el período</div><div class="empty-state__desc">No hay colaboradores activos en ${escapeHtml(MESES[month - 1])} ${year} o el filtro no coincide.</div></div></td></tr>`;
      tfoot.innerHTML = '';
      renderIssues([]);
      return;
    }

    tbody.innerHTML = rows.map((r) => `
      <tr>
        <td><span class="badge badge--muted">${escapeHtml(r.docType || '—')}</span></td>
        <td class="cell-num" style="text-align:left;font-variant-numeric:tabular-nums;">${escapeHtml(r.docNumber || '—')}</td>
        <td><div class="table__name">${escapeHtml(r.name || '—')}</div>${r.issues.length ? `<div style="font-size:var(--font-size-xs);color:var(--color-warning);margin-top:2px;">${escapeHtml(r.issues[0])}${r.issues.length > 1 ? ` (+${r.issues.length - 1})` : ''}</div>` : ''}</td>
        <td class="cell-num">${fmtInt(r.diasTrab)}</td>
        <td class="cell-num">${fmtInt(r.diasPermiso)}</td>
        <td class="cell-num">${fmtInt(r.diasFalta)}</td>
        <td class="cell-num">${fmtInt(r.diasDescMedico)}</td>
        <td class="cell-num">${fmtInt(r.diasVacac)}</td>
        <td class="cell-num" title="Máx. mes: ${plainHours(r.horasMax)} h · Tardanzas descontadas: ${plainHours(r.tardanzasHoras)} h">${fmtInt(r.horasOrdin)}</td>
        <td class="cell-num">${fmt(r.remunBasico)}</td>
        <td class="cell-num">${fmt(r.bonificacion)}</td>
        <td class="cell-num">${fmt(r.remunVacac)}</td>
        <td class="cell-num">${fmt(r.asigFamiliar)}</td>
        <td class="cell-num">${fmt(r.gratif)}</td>
        <td class="cell-num">${fmt(r.bonifExtra)}</td>
        <td class="cell-num">${fmt(r.cts)}</td>
        <td class="cell-num">${fmt(r.ctsTrunca)}</td>
        <td class="cell-num">${fmt(r.ctsPendiente)}</td>
        <td class="cell-num">${fmt(r.vacPendientes)}</td>
        <td class="cell-num">${fmt(r.vacTruncas)}</td>
        <td class="cell-num">${fmt(r.gratifPendientes)}</td>
        <td class="cell-num">${fmt(r.gratifTrunca)}</td>
        <td class="cell-num">${fmt(r.bonificacionExtraord)}</td>
        <td class="cell-num">${fmt(r.remunPendientes)}</td>
        <td class="cell-num">${fmt(r.adelanto)}</td>
        <td class="cell-num">${fmt(r.otrosDescNoDeduc)}</td>
        <td class="cell-num">${fmt(r.snp)}</td>
        <td class="cell-num">${fmt(r.comisionAfp)}</td>
        <td class="cell-num">${fmt(r.renta5ta)}</td>
        <td class="cell-num">${fmt(r.primaSeguroAfp)}</td>
        <td class="cell-num">${fmt(r.sppObligatoria)}</td>
        <td class="cell-num cell-neto">${fmt(r.netoPagar)}</td>
        <td class="cell-num cell-neto">${fmt(r.totalNeto)}</td>
        <td class="cell-num">${fmt(r.aporteEmpl)}</td>
        <td class="cell-num">${fmt(r.totalEssalud)}</td>
      </tr>`).join('');

    const t = plameExporterService.totals(rows);
    tfoot.innerHTML = `
      <tr>
        <td colspan="2"></td>
        <td><strong>TOTALES</strong></td>
        <td class="cell-num"><strong>${fmtInt(t.diasTrab)}</strong></td>
        <td class="cell-num"><strong>${fmtInt(t.diasPermiso)}</strong></td>
        <td class="cell-num"><strong>${fmtInt(t.diasFalta)}</strong></td>
        <td class="cell-num"><strong>${fmtInt(t.diasDescMedico)}</strong></td>
        <td class="cell-num"><strong>${fmtInt(t.diasVacac)}</strong></td>
        <td class="cell-num"><strong>${fmtInt(t.horasOrdin)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.remunBasico)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.bonificacion)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.remunVacac)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.asigFamiliar)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.gratif)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.bonifExtra)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.cts)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.ctsTrunca)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.ctsPendiente)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.vacPendientes)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.vacTruncas)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.gratifPendientes)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.gratifTrunca)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.bonificacionExtraord)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.remunPendientes)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.adelanto)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.otrosDescNoDeduc)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.snp)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.comisionAfp)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.renta5ta)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.primaSeguroAfp)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.sppObligatoria)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.netoPagar)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.totalNeto)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.aporteEmpl)}</strong></td>
        <td class="cell-num"><strong>${fmt(t.totalEssalud)}</strong></td>
      </tr>`;

    renderIssues(rows);
  }

  yearSel.addEventListener('change', () => { year = Number(yearSel.value); updateFileName(); render(); });
  monthSel.addEventListener('change', () => { month = Number(monthSel.value); updateFileName(); render(); });
  searchI.addEventListener('input', () => { search = searchI.value || ''; render(); });

  root.querySelector('[data-copy-file]').addEventListener('click', async () => {
    const text = plameFileBase({ year, month });
    try {
      if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error('Sin portapapeles');
      await navigator.clipboard.writeText(text);
      showToast(`Nombre copiado: ${text}`);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        showToast(`Nombre copiado: ${text}`);
      } catch {
        showToast(`Copia manual: ${text}`, 'error');
      }
      ta.remove();
    }
  });

  root.querySelector('[data-export-csv]').addEventListener('click', () => {
    const rows = getRows();
    if (!rows.length) { showToast('No hay filas para exportar.', 'error'); return; }
    plameExporterService.exportCsv(rows, { year, month });
    showToast(`CSV generado: ${plameFileBase({ year, month })}.csv`);
  });
  root.querySelector('[data-export-xlsx]').addEventListener('click', async () => {
    const rows = getRows();
    if (!rows.length) { showToast('No hay filas para exportar.', 'error'); return; }
    try {
      const ruc = activeRuc();
      await plameExporterService.exportXlsx(rows, { year, month }, { ruc });
      showToast(`Excel generado: ${ruc ? `${ruc}_` : ''}${plameFileBase({ year, month })}.xlsx`);
    } catch (err) { showToast(err.message || String(err), 'error'); }
  });
  root.querySelector('[data-export-jorrem]').addEventListener('click', () => {
    const rows = getRows();
    if (!rows.length) { showToast('No hay filas para exportar.', 'error'); return; }
    const sourceRows = rows.map((r) => ({
      employee: r.employee,
      calc: r.calc,
      attendance: r.attendance,
      horasOrdin: r.horasOrdin,
    }));
    plameExporterService.exportJorRem(sourceRows, { year, month });
    showToast('Archivos PLAME .jor y .rem generados.');
  });

  updateFileName();
  render();
}
