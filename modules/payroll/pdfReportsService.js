/* ============================================================================
   pdfReportsService.js — Boletas y certificados en PDF (+ ZIP masivo)
   ----------------------------------------------------------------------------
   - Boleta de Pago bajo formato legal D.S. 001-98-TR (individual o masiva ZIP).
   - Certificado de Depósito de CTS semestral.
   - Certificado de Liquidación de Beneficios Sociales (LBS).
   Usa jsPDF y JSZip cargados desde CDN (ESM) de forma diferida.
   ========================================================================== */

import { money, sanitizeText, downloadBlob, fmtDate } from './payrollUtils.js';
import { MESES } from './payrollConfig.js';

async function loadJsPDF() {
  const mod = await import('https://esm.sh/jspdf@2');
  return mod.jsPDF || mod.default;
}
async function loadJSZip() {
  const mod = await import('https://esm.sh/jszip@3');
  return mod.default || mod;
}

function logoFormat(dataUrl) {
  const m = String(dataUrl || '').match(/^data:image\/([a-zA-Z0-9+.-]+);base64,/);
  if (!m) return null;
  const type = m[1].toLowerCase();
  if (type === 'png') return 'PNG';
  if (type === 'jpeg' || type === 'jpg') return 'JPEG';
  if (type === 'webp') return 'WEBP';
  return null;
}

function drawLogo(doc, company, x, y, maxW, maxH) {
  const src = company?.logo;
  const fmt = logoFormat(src);
  if (!src || !fmt) return 0;
  try {
    const props = doc.getImageProperties(src);
    const ratio = (props.width || 1) / (props.height || 1);
    let w = maxW;
    let h = w / ratio;
    if (h > maxH) {
      h = maxH;
      w = h * ratio;
    }
    doc.addImage(src, fmt, x, y + (maxH - h) / 2, w, h, undefined, 'FAST');
    return w;
  } catch {
    return 0;
  }
}

/** Dibuja la cabecera institucional y devuelve la coordenada Y siguiente. */
function drawHeader(doc, company, title, subtitle = '') {
  const W = doc.internal.pageSize.getWidth();
  const headerH = 82;
  doc.setFillColor(62, 39, 35);
  doc.rect(0, 0, W, headerH, 'F');

  const logoW = drawLogo(doc, company, 40, 11, 60, 60);
  const textX = 40 + (logoW ? logoW + 14 : 0);
  const rightLimit = W - 220;

  doc.setTextColor(255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  const nameLines = doc.splitTextToSize(sanitizeText(company?.name || 'Empresa'), Math.max(120, rightLimit - textX)).slice(0, 2);
  doc.text(nameLines, textX, 26);
  const afterNameY = 26 + (nameLines.length - 1) * 13;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`RUC: ${sanitizeText(company?.ruc || '—')}`, textX, afterNameY + 18);

  if (subtitle) {
    doc.setFontSize(8.5);
    doc.text(sanitizeText(subtitle), textX, afterNameY + 32);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  const titleLines = doc.splitTextToSize(title, 190);
  doc.text(titleLines, W - 40, 30, { align: 'right' });
  doc.setTextColor(26, 26, 26);
  return headerH + 22;
}

function drawSignatures(doc, y, leftLabel = 'Empleador', rightLabel = 'Trabajador') {
  const W = doc.internal.pageSize.getWidth();
  const leftX = 70;
  const leftEnd = 250;
  const rightEnd = W - 70;
  const rightX = W - 250;
  doc.setDrawColor(120);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.line(leftX, y, leftEnd, y);
  doc.line(rightX, y, rightEnd, y);
  doc.text(leftLabel, (leftX + leftEnd) / 2, y + 14, { align: 'center' });
  doc.text(rightLabel, (rightX + rightEnd) / 2, y + 14, { align: 'center' });
  doc.setFontSize(8);
  doc.setTextColor(90);
  doc.text('Firma y sello', (leftX + leftEnd) / 2, y + 26, { align: 'center' });
  doc.text('Firma', (rightX + rightEnd) / 2, y + 26, { align: 'center' });
  doc.text('Nombre / DNI: __________________', (leftX + leftEnd) / 2, y + 40, { align: 'center' });
  doc.text('Nombre / DNI: __________________', (rightX + rightEnd) / 2, y + 40, { align: 'center' });
  doc.setTextColor(26, 26, 26);
  return y + 52;
}

function textPair(doc, label, value, x, y, valueX) {
  doc.setFont('helvetica', 'bold');
  doc.text(label, x, y);
  doc.setFont('helvetica', 'normal');
  doc.text(String(value || '—'), valueX, y);
}

/** Construye la boleta de pago (D.S. 001-98-TR). */
export function payslipDoc(JsPDF, employee, period, calc, company) {
  const doc = new JsPDF({ unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  let y = drawHeader(doc, company, 'BOLETA DE PAGO', `Período: ${MESES[period.month - 1]} ${period.year}`);

  doc.setFontSize(9);
  doc.setTextColor(26, 26, 26);
  textPair(doc, 'Trabajador:', sanitizeText(employee.name), 40, y, 120);
  y += 16;
  textPair(doc, 'Documento:', `${employee.docType || ''} ${employee.docNumber || ''}`.trim(), 40, y, 120);
  textPair(doc, 'Cargo:', sanitizeText(employee.position || '—'), W / 2 + 10, y, W / 2 + 70);
  y += 16;
  textPair(doc, 'Régimen:', employee.pensionType === 'AFP' ? `AFP ${employee.afp || ''}`.trim() : 'ONP', 40, y, 120);
  textPair(doc, 'Fecha de ingreso:', fmtDate(employee.startDate) || '—', W / 2 + 10, y, W / 2 + 90);
  y += 14;
  doc.setDrawColor(231, 224, 216);
  doc.line(40, y, W - 40, y);
  y += 18;

  const colW = (W - 90) / 2;
  const leftX = 40;
  const rightX = 50 + colW;
  const rowH = 18;

  doc.setFillColor(245, 239, 235);
  doc.rect(leftX, y, colW, 22, 'F');
  doc.rect(rightX, y, colW, 22, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('INGRESOS', leftX + 8, y + 14);
  doc.text('DESCUENTOS', rightX + 8, y + 14);
  y += 30;

  const earnings = [
    ['Sueldo básico', calc.basico],
    ['Asignación familiar', calc.asigFamiliar],
    ['Remuneración vacacional', calc.vacaciones],
    ['Bonificaciones', calc.bonificaciones],
    ['Horas extras', calc.overtime],
  ];
  const discounts = [
    ['Pensión', calc.pension],
    ['Renta 5ta categoría', calc.renta5ta],
    ['Tardanzas / faltas', calc.tardanzas],
    ['Préstamos / adelantos / quincenas', calc.prestamos],
  ];

  doc.setFont('helvetica', 'normal');
  const maxRows = Math.max(earnings.length, discounts.length);
  for (let i = 0; i < maxRows; i++) {
    if (earnings[i]) {
      doc.text(earnings[i][0], leftX + 8, y);
      doc.text(money(earnings[i][1]), leftX + colW - 8, y, { align: 'right' });
    }
    if (discounts[i]) {
      doc.text(discounts[i][0], rightX + 8, y);
      doc.text(money(discounts[i][1]), rightX + colW - 8, y, { align: 'right' });
    }
    y += rowH;
  }

  y += 4;
  doc.setDrawColor(231, 224, 216);
  doc.line(40, y, W - 40, y);
  y += 16;
  doc.setFont('helvetica', 'bold');
  doc.text('Total bruto', leftX + 8, y);
  doc.text(money(calc.totalBruto), leftX + colW - 8, y, { align: 'right' });
  doc.text('Total descuentos', rightX + 8, y);
  doc.text(money(calc.totalRetenciones), rightX + colW - 8, y, { align: 'right' });
  y += 28;

  doc.setFillColor(62, 39, 35);
  doc.rect(40, y, W - 80, 34, 'F');
  doc.setTextColor(255);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text('NETO A PAGAR', 52, y + 22);
  doc.text(money(calc.neto), W - 52, y + 22, { align: 'right' });
  doc.setTextColor(26, 26, 26);
  doc.setFontSize(9);

  y += 54;
  doc.setFont('helvetica', 'normal');
  doc.text(`Aportes del empleador (informativo): Essalud ${money(calc.essalud)}   ·   Vida Ley ${money(calc.vidaLey)}`, 40, y);

  const sigY = Math.max(y + 70, doc.internal.pageSize.getHeight() - 120);
  drawSignatures(doc, sigY, 'Empleador', 'Trabajador');

  doc.setFontSize(8);
  doc.setTextColor(110);
  doc.text(`Generado el ${fmtDate(new Date().toISOString())} · Portal FICA`, 40, doc.internal.pageSize.getHeight() - 30);
  doc.setTextColor(26, 26, 26);

  return doc;
}

export const pdfReportsService = {
  async downloadPayslip(employee, period, calc, company) {
    const JsPDF = await loadJsPDF();
    const doc = payslipDoc(JsPDF, employee, period, calc, company);
    const name = `BOLETA_${sanitizeText(employee.name).replace(/\s+/g, '_')}_${period.year}${String(period.month).padStart(2, '0')}.pdf`;
    doc.save(name);
  },

  /** Genera todas las boletas del período en un ZIP. */
  async downloadMassPayslipsZip(rows, period, company) {
    const JsPDF = await loadJsPDF();
    const JSZip = await loadJSZip();
    const zip = new JSZip();
    rows.forEach(({ employee, calc }) => {
      const doc = payslipDoc(JsPDF, employee, period, calc, company);
      const name = `BOLETA_${sanitizeText(employee.name).replace(/\s+/g, '_')}_${period.year}${String(period.month).padStart(2, '0')}.pdf`;
      zip.file(name, doc.output('blob'));
    });
    const blob = await zip.generateAsync({ type: 'blob' });
    downloadBlob(`BOLETAS_${period.year}${String(period.month).padStart(2, '0')}.zip`, blob);
  },

  /** Certificado de depósito de CTS semestral. */
  async downloadCtSCertificate(employee, period, cts, company) {
    const JsPDF = await loadJsPDF();
    const doc = new JsPDF({ unit: 'pt', format: 'a4' });
    const W = doc.internal.pageSize.getWidth();
    let y = drawHeader(doc, company, 'CONSTANCIA DE DEPÓSITO DE CTS', `Período: ${period.semestre || period.year}`);
    doc.setFontSize(10);
    textPair(doc, 'Trabajador:', sanitizeText(employee.name), 40, y, 150);
    y += 18;
    textPair(doc, 'Documento:', `${employee.docType || ''} ${employee.docNumber || ''}`.trim(), 40, y, 150);
    y += 18;
    textPair(doc, 'Sueldo computable:', money(cts.base), 40, y, 150);
    y += 18;
    textPair(doc, 'Días computables:', String(cts.diasComputables ?? '—'), 40, y, 150);
    y += 30;

    doc.setFillColor(245, 239, 235);
    doc.rect(40, y, W - 80, 40, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text('Monto depositado:', 52, y + 25);
    doc.text(money(cts.monto), W - 52, y + 25, { align: 'right' });

    const sigY = Math.max(y + 90, doc.internal.pageSize.getHeight() - 120);
    drawSignatures(doc, sigY);
    doc.setFontSize(8);
    doc.setTextColor(110);
    doc.text(`Emitido el ${fmtDate(new Date().toISOString())}.`, 40, doc.internal.pageSize.getHeight() - 30);
    doc.save(`CTS_${sanitizeText(employee.name).replace(/\s+/g, '_')}.pdf`);
  },

  /** Certificado de Liquidación de Beneficios Sociales. */
  async downloadLbsCertificate(liq, company) {
    const JsPDF = await loadJsPDF();
    const doc = new JsPDF({ unit: 'pt', format: 'a4' });
    const W = doc.internal.pageSize.getWidth();
    let y = drawHeader(doc, company, 'LIQUIDACIÓN DE BENEFICIOS SOCIALES');

    const emp = liq.employee || {};
    doc.setFontSize(9);
    textPair(doc, 'Trabajador:', sanitizeText(emp.name), 40, y, 130);
    textPair(doc, 'Documento:', `${emp.docType || ''} ${emp.docNumber || ''}`.trim(), W / 2 + 10, y, W / 2 + 80);
    y += 16;
    textPair(doc, 'Cargo:', sanitizeText(emp.position || '—'), 40, y, 130);
    textPair(doc, 'Fecha de cese:', liq.fechaCese || '—', W / 2 + 10, y, W / 2 + 80);
    y += 16;
    textPair(doc, 'Motivo:', sanitizeText(liq.motivoLabel || liq.motivo || '—'), 40, y, 130);
    textPair(doc, 'Régimen:', sanitizeText(liq.regimen || '—'), W / 2 + 10, y, W / 2 + 80);
    y += 14;
    doc.setDrawColor(231, 224, 216);
    doc.line(40, y, W - 40, y);
    y += 20;

    const rows = [
      ['CTS trunca', liq.cts?.monto],
      ['Vacaciones truncas', liq.vacaciones?.truncas],
      ['Vacaciones pendientes', liq.vacaciones?.pendientes],
      ['Gratificación trunca', liq.gratificacion?.monto],
      ['Bonificación extraordinaria', liq.gratificacion?.bonoExtra],
      ['Deducciones', liq.deducciones?.total],
    ];

    doc.setFillColor(245, 239, 235);
    doc.rect(40, y - 12, W - 80, 20, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('Concepto', 50, y);
    doc.text('Importe', W - 50, y, { align: 'right' });
    y += 16;
    doc.setFont('helvetica', 'normal');

    rows.forEach(([label, value]) => {
      doc.text(String(label), 50, y);
      doc.text(money(value), W - 50, y, { align: 'right' });
      y += 18;
    });

    y += 4;
    doc.setDrawColor(231, 224, 216);
    doc.line(40, y, W - 40, y);
    y += 24;
    doc.setFillColor(62, 39, 35);
    doc.rect(40, y - 14, W - 80, 32, 'F');
    doc.setTextColor(255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text('NETO A PAGAR:', 52, y + 6);
    doc.text(money(liq.neto), W - 52, y + 6, { align: 'right' });
    doc.setTextColor(26, 26, 26);

    const sigY = Math.max(y + 80, doc.internal.pageSize.getHeight() - 120);
    drawSignatures(doc, sigY);
    doc.setFontSize(8);
    doc.setTextColor(110);
    doc.text(`Generado el ${fmtDate(new Date().toISOString())} · Portal FICA`, 40, doc.internal.pageSize.getHeight() - 30);
    doc.save(`LIQUIDACION_${sanitizeText(emp.name).replace(/\s+/g, '_')}.pdf`);
  },
};
