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
import { liquidationService } from './liquidationService.js';
import { MESES } from './payrollConfig.js';
import { num, round2 } from './payrollUtils.js';
import { plameExporterService } from './plameExporterService.js';
import { ICONS, escapeHtml, showToast } from '../../js/utils.js';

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

function liquidationForMonth(employeeId, year, month) {
  const list = liquidationService.list ? liquidationService.list() : [];
  const mm = String(month).padStart(2, '0');
  const prefix = `${year}-${mm}`;
  return list.find((l) => String(l.employeeId || '') === String(employeeId) && String(l.fechaCese || '').slice(0, 7) === prefix) || null;
}

function buildPlameRows(year, month) {
  const employees = payrollService.listEmployees().filter((e) => e.active !== false && inPeriod(e, year, month));
  return employees.map((emp) => {
    const calc = calcRow(emp, payrollService.deriveMonthInputs(emp, year, month), year, month);
    const att = attendanceService.summarize(emp.id, year, month, getBaseSalary(emp, year, month));
    const recs = att.records || [];
    const diasPermiso = countByType(recs, 'licencia');
    const diasFalta = countByType(recs, 'falta');
    const diasDescMedico = countByType(recs, 'descanso_medico');
    const diasVacac = countByType(recs, 'vacaciones');
    const diasTrab = Number(calc?.days || 0);
    const horasOrdin = round2(diasTrab * 8);

    const liq = liquidationForMonth(emp.id, year, month);
    const isAfp = emp.pensionType === 'AFP';
    const snp = isAfp ? 0 : n2(calc?.pension);
    const sppObligatoria = isAfp ? n2(calc?.afpPension) : 0;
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
      otrosDescNoDeduc: 0,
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
  if (r.horasOrdin < 0 || r.horasOrdin > 31 * 8) issues.push('Horas ordinarias desfasadas');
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
        <p class="text-muted" style="font-size:var(--font-size-xs);margin-top:var(--space-3);">Montos en soles con 2 decimales. “-” indica valor cero/vacío. La liquidación se muestra cuando existe una liquidación registrada en el mes seleccionado.</p>
      </div>
    </div>`;

  const yearSel = root.querySelector('[data-year]');
  const monthSel = root.querySelector('[data-month]');
  const searchI = root.querySelector('[data-search]');
  const tbody = root.querySelector('[data-tbody]');
  const tfoot = root.querySelector('[data-tfoot]');
  const issuesEl = root.querySelector('[data-issues]');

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
        <td class="cell-num">${fmtInt(r.horasOrdin)}</td>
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

  yearSel.addEventListener('change', () => { year = Number(yearSel.value); render(); });
  monthSel.addEventListener('change', () => { month = Number(monthSel.value); render(); });
  searchI.addEventListener('input', () => { search = searchI.value || ''; render(); });

  root.querySelector('[data-export-csv]').addEventListener('click', () => {
    const rows = getRows();
    if (!rows.length) { showToast('No hay filas para exportar.', 'error'); return; }
    plameExporterService.exportCsv(rows, { year, month });
    showToast('CSV PLAME generado.');
  });
  root.querySelector('[data-export-xlsx]').addEventListener('click', async () => {
    const rows = getRows();
    if (!rows.length) { showToast('No hay filas para exportar.', 'error'); return; }
    try {
      await plameExporterService.exportXlsx(rows, { year, month });
      showToast('Excel PLAME generado.');
    } catch (err) { showToast(err.message || String(err), 'error'); }
  });
  root.querySelector('[data-export-jorrem]').addEventListener('click', () => {
    const rows = getRows();
    if (!rows.length) { showToast('No hay filas para exportar.', 'error'); return; }
    const sourceRows = rows.map((r) => ({ employee: r.employee, calc: r.calc, attendance: r.attendance }));
    plameExporterService.exportJorRem(sourceRows, { year, month });
    showToast('Archivos PLAME .jor y .rem generados.');
  });

  render();
}
