import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

/**
 * Generates a realistic multi-page sample PDF with headings, paragraphs,
 * vector shapes, a summary table, and interactive AcroForm fields.
 */
export async function generateSamplePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('PDF-Toolkit Sample Specification');
  doc.setAuthor('PDF-Toolkit');
  doc.setSubject('Interactive Workstation Feature Showcase');
  doc.setKeywords(['PDF', 'Tauri', 'React', 'Rust', 'Workstation']);
  doc.setCreator('PDF-Toolkit Sample Generator');
  doc.setProducer('pdf-lib');
  doc.setCreationDate(new Date('2026-01-15T09:00:00Z'));
  doc.setModificationDate(new Date('2026-01-15T09:00:00Z'));

  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await doc.embedFont(StandardFonts.Courier);

  const pageWidth = 595.28; // A4 pt
  const pageHeight = 841.89;
  const accent = rgb(0.145, 0.388, 0.922);
  const ink = rgb(0.067, 0.094, 0.153);
  const muted = rgb(0.392, 0.455, 0.545);
  const border = rgb(0.843, 0.863, 0.898);
  const softBg = rgb(0.953, 0.965, 0.988);

  // Page 1: Cover / Overview + Table
  const p1 = doc.addPage([pageWidth, pageHeight]);
  p1.drawRectangle({ x: 0, y: pageHeight - 140, width: pageWidth, height: 140, color: accent });
  p1.drawText('PDF-Toolkit', {
    x: 48,
    y: pageHeight - 72,
    size: 30,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  p1.drawText('High-Performance Local-First PDF Workstation Specification', {
    x: 48,
    y: pageHeight - 102,
    size: 13,
    font: fontRegular,
    color: rgb(0.86, 0.91, 1),
  });

  p1.drawText('1. Executive Summary', { x: 48, y: 650, size: 16, font: fontBold, color: ink });
  const introLines = [
    'This sample document demonstrates PDF-Toolkit rendering, vector fidelity, tables,',
    'annotations, and interactive AcroForm fields. Built on Tauri v2 with a native Rust',
    'lopdf processing engine and a virtualized PDF.js viewport, all operations execute',
    'locally on your machine with zero cloud uploads or telemetry.',
  ];
  introLines.forEach((line, i) => {
    p1.drawText(line, { x: 48, y: 622 - i * 18, size: 11, font: fontRegular, color: muted });
  });

  // Feature cards (vector shapes)
  const cards = [
    { title: 'Zero-Copy Viewport', lines: ['LRU canvas pooling &', 'DPR-aware rendering'] },
    { title: 'Native Rust Engine', lines: ['Fast merge, split,', 'optimize & redaction'] },
    { title: 'Rich Annotations', lines: ['Markup, ink, callouts,', 'stamps & measurement'] },
  ];
  cards.forEach((card, idx) => {
    const cx = 48 + idx * 172;
    const cy = 468;
    p1.drawRectangle({
      x: cx,
      y: cy,
      width: 156,
      height: 68,
      color: softBg,
      borderColor: border,
      borderWidth: 1,
    });
    p1.drawRectangle({ x: cx, y: cy + 64, width: 156, height: 4, color: accent });
    p1.drawText(card.title, { x: cx + 10, y: cy + 44, size: 10.5, font: fontBold, color: ink });
    card.lines.forEach((line, li) => {
      p1.drawText(line, {
        x: cx + 10,
        y: cy + 28 - li * 11,
        size: 8.5,
        font: fontRegular,
        color: muted,
      });
    });
  });

  // Architecture Table
  p1.drawText('2. Engine Architecture Matrix', { x: 48, y: 422, size: 16, font: fontBold, color: ink });
  const tableTop = 398;
  const colX = [48, 178, 348, 547];
  const rows: [string, string, string][] = [
    ['Subsystem', 'Technology', 'Primary Responsibility'],
    ['Desktop Shell', 'Tauri v2 + WebView2', 'Native windowing, dialogs, filesystem IPC'],
    ['Viewer Engine', 'PDF.js (local worker)', 'Text layer, search, virtualized canvas'],
    ['Client Editor', 'pdf-lib + fontkit', 'Annotations, AcroForms, overlays, fallback'],
    ['Native Engine', 'Rust (lopdf + rayon)', 'Batch ops, optimization, security, diff'],
  ];
  rows.forEach((row, r) => {
    const ry = tableTop - r * 28;
    const isHeader = r === 0;
    p1.drawRectangle({
      x: colX[0],
      y: ry - 20,
      width: colX[3] - colX[0],
      height: 28,
      color: isHeader ? ink : r % 2 === 0 ? softBg : rgb(1, 1, 1),
      borderColor: border,
      borderWidth: 0.75,
    });
    row.forEach((cell, c) => {
      p1.drawText(cell, {
        x: colX[c] + 8,
        y: ry - 10,
        size: 9.5,
        font: isHeader ? fontBold : c === 0 ? fontBold : fontRegular,
        color: isHeader ? rgb(1, 1, 1) : ink,
      });
    });
  });

  p1.drawText('Page 1 of 3  |  PDF-Toolkit Sample', {
    x: 48,
    y: 34,
    size: 9,
    font: fontMono,
    color: muted,
  });

  // Page 2: Vector Graphics & Review Checklist
  const p2 = doc.addPage([pageWidth, pageHeight]);
  p2.drawText('3. Vector Graphics & Measurement Target', {
    x: 48,
    y: pageHeight - 64,
    size: 16,
    font: fontBold,
    color: ink,
  });
  p2.drawText('Use the annotation and measurement tools on this page to verify accuracy.', {
    x: 48,
    y: pageHeight - 88,
    size: 10.5,
    font: fontRegular,
    color: muted,
  });

  // Grid rectangle
  const gx = 48;
  const gy = 480;
  const gw = 499;
  const gh = 240;
  p2.drawRectangle({ x: gx, y: gy, width: gw, height: gh, color: softBg, borderColor: border, borderWidth: 1 });
  for (let x = gx + 50; x < gx + gw; x += 50) {
    p2.drawLine({
      start: { x, y: gy },
      end: { x, y: gy + gh },
      color: rgb(0.87, 0.9, 0.95),
      thickness: 0.5,
    });
  }
  for (let y = gy + 40; y < gy + gh; y += 40) {
    p2.drawLine({
      start: { x: gx, y },
      end: { x: gx + gw, y },
      color: rgb(0.87, 0.9, 0.95),
      thickness: 0.5,
    });
  }
  p2.drawCircle({
    x: 190,
    y: 600,
    size: 62,
    color: rgb(0.23, 0.51, 0.96),
    opacity: 0.18,
    borderColor: accent,
    borderWidth: 2,
  });
  p2.drawRectangle({
    x: 310,
    y: 545,
    width: 170,
    height: 110,
    color: rgb(0.086, 0.639, 0.29),
    opacity: 0.15,
    borderColor: rgb(0.086, 0.639, 0.29),
    borderWidth: 2,
  });
  p2.drawText('170 x 110 pt', { x: 360, y: 596, size: 10, font: fontMono, color: ink });
  p2.drawText('r = 62 pt', { x: 162, y: 596, size: 10, font: fontMono, color: ink });

  p2.drawText('4. QA Verification Checklist', { x: 48, y: 430, size: 16, font: fontBold, color: ink });
  const checklist = [
    '[ ] Confirm smooth continuous scrolling across all 3 pages at 125% zoom',
    '[ ] Verify text selection and highlight annotation placement',
    '[ ] Test Rotate, Dark / Sepia reading theme, and Thumbnail Sidebar',
    '[ ] Fill out the interactive AcroForm fields on Page 3',
    '[ ] Export modified document and reopen to confirm persistence',
  ];
  checklist.forEach((item, i) => {
    p2.drawText(item, { x: 56, y: 398 - i * 24, size: 10.5, font: fontRegular, color: ink });
  });

  p2.drawText('Page 2 of 3  |  PDF-Toolkit Sample', {
    x: 48,
    y: 34,
    size: 9,
    font: fontMono,
    color: muted,
  });

  // Page 3: Interactive AcroForm
  const p3 = doc.addPage([pageWidth, pageHeight]);
  p3.drawText('5. Interactive AcroForm Demo', {
    x: 48,
    y: pageHeight - 64,
    size: 16,
    font: fontBold,
    color: ink,
  });
  p3.drawText('Complete the form below to test native PDF field editing and export.', {
    x: 48,
    y: pageHeight - 88,
    size: 10.5,
    font: fontRegular,
    color: muted,
  });

  const form = doc.getForm();

  p3.drawText('Full Name', { x: 48, y: 716, size: 10, font: fontBold, color: ink });
  const nameField = form.createTextField('applicant.name');
  nameField.setText('Jane Doe');
  nameField.addToPage(p3, {
    x: 48,
    y: 684,
    width: 240,
    height: 26,
    borderWidth: 0.75,
    borderColor: border,
    backgroundColor: rgb(1, 1, 1),
  });
  nameField.setFontSize(12);

  p3.drawText('Department', { x: 312, y: 716, size: 10, font: fontBold, color: ink });
  const deptField = form.createDropdown('applicant.department');
  deptField.addOptions(['Engineering', 'Design', 'Product', 'Operations', 'Legal']);
  deptField.select('Engineering');
  deptField.addToPage(p3, {
    x: 312,
    y: 684,
    width: 235,
    height: 26,
    borderWidth: 0.75,
    borderColor: border,
    backgroundColor: rgb(1, 1, 1),
  });
  deptField.setFontSize(12);

  p3.drawText('Review Notes', { x: 48, y: 646, size: 10, font: fontBold, color: ink });
  const notesField = form.createTextField('review.notes');
  notesField.enableMultiline();
  notesField.setText('Verified layout fidelity, search performance, and local saving.');
  notesField.addToPage(p3, {
    x: 48,
    y: 556,
    width: 499,
    height: 84,
    borderWidth: 0.75,
    borderColor: border,
    backgroundColor: rgb(1, 1, 1),
  });
  notesField.setFontSize(11);

  const approveCheck = form.createCheckBox('review.approved');
  approveCheck.addToPage(p3, {
    x: 48,
    y: 514,
    width: 16,
    height: 16,
    borderWidth: 1,
    borderColor: accent,
    backgroundColor: rgb(1, 1, 1),
  });
  approveCheck.check();
  form.updateFieldAppearances(fontRegular);
  p3.drawText('I approve this document for local archive', {
    x: 74,
    y: 518,
    size: 10.5,
    font: fontRegular,
    color: ink,
  });

  p3.drawText('Page 3 of 3  |  PDF-Toolkit Sample', {
    x: 48,
    y: 34,
    size: 9,
    font: fontMono,
    color: muted,
  });

  return doc.save();
}

/**
 * Generates an N-page stress-test PDF for virtualized scrolling and render benchmarking.
 */
export async function generateStressTestPdf(pageCount: number): Promise<Uint8Array> {
  const safeCount = Math.max(1, Math.min(pageCount, 1000));
  const doc = await PDFDocument.create();
  doc.setTitle(`PDF-Toolkit Stress Test (${safeCount} pages)`);
  doc.setCreator('PDF-Toolkit Benchmark');

  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const pageWidth = 595.28;
  const pageHeight = 841.89;

  for (let i = 0; i < safeCount; i++) {
    const page = doc.addPage([pageWidth, pageHeight]);
    const hue = (i * 19) % 100;
    const bandColor = rgb(0.15 + (hue / 100) * 0.2, 0.35, 0.85 - (hue / 100) * 0.3);

    page.drawRectangle({ x: 0, y: pageHeight - 16, width: pageWidth, height: 16, color: bandColor });
    page.drawText(`Stress Test Page ${i + 1} / ${safeCount}`, {
      x: 48,
      y: pageHeight - 62,
      size: 20,
      font: fontBold,
      color: rgb(0.08, 0.1, 0.15),
    });
    page.drawText(
      `Benchmark payload block for page ${i + 1}. Virtualized viewport keeps memory bounded.`,
      { x: 48, y: pageHeight - 92, size: 10.5, font: fontRegular, color: rgb(0.35, 0.4, 0.48) },
    );

    // Lightweight vector bars for realistic canvas raster work
    for (let bar = 0; bar < 8; bar++) {
      const y = pageHeight - 150 - bar * 32;
      const w = 140 + ((i * 37 + bar * 53) % 340);
      page.drawRectangle({
        x: 48,
        y,
        width: w,
        height: 16,
        color: bar % 2 === 0 ? rgb(0.92, 0.94, 0.98) : rgb(0.86, 0.9, 0.97),
      });
    }

    page.drawText(`INDEX:${String(i + 1).padStart(4, '0')}  |  A4 595.28x841.89 pt`, {
      x: 48,
      y: 36,
      size: 9,
      font: fontRegular,
      color: rgb(0.45, 0.5, 0.58),
    });
  }

  return doc.save();
}
