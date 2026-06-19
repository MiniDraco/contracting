/* =========================================================================
 * Field-Flow · pdf.js
 * Branded invoice PDF generator built on jsPDF. Loads jsPDF lazily from a
 * CDN the first time it's needed — keeps the initial page weight small for
 * users who never print an invoice.
 *
 * The visual is a single-letter-page document:
 *   FIELD-FLOW logo block + invoice meta (top-right)
 *   Bill-to block
 *   Job description
 *   Line items table (description / qty / unit price / line total)
 *   Labor line
 *   Totals stack right-aligned
 *   Photos appendix (one per page after the invoice)
 *
 * Usage:
 *   await CFF.pdf.generateInvoicePDF(invoice, job, contractor);
 *   // -> triggers a browser download of CT-7782-invoice.pdf
 * ========================================================================= */
(function () {
  const CFF = (window.CFF = window.CFF || {});
  const { fmt$, formatDuration } = CFF.utils;

  const JSPDF_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
  let _jspdfPromise = null;

  /**
   * Load jsPDF UMD bundle on demand. Resolves to the jsPDF constructor. The
   * UMD bundle parks itself at window.jspdf.jsPDF — we normalise that here
   * so callers never have to remember the wrapping.
   */
  function loadJsPDF() {
    if (window.jspdf && window.jspdf.jsPDF) {
      return Promise.resolve(window.jspdf.jsPDF);
    }
    if (_jspdfPromise) return _jspdfPromise;
    _jspdfPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = JSPDF_CDN;
      s.onload = () => {
        if (window.jspdf && window.jspdf.jsPDF) resolve(window.jspdf.jsPDF);
        else reject(new Error('jsPDF loaded but constructor missing.'));
      };
      s.onerror = () => reject(new Error('Failed to load jsPDF from CDN.'));
      document.head.appendChild(s);
    });
    return _jspdfPromise;
  }

  /* ---------------- drawing helpers ---------------- */

  // Brand palette — kept here rather than read from CSS so the PDF doesn't
  // change appearance if the user is on a fork with a different theme.
  const COLORS = {
    ink:   [22, 28, 36],
    muted: [110, 118, 134],
    rule:  [220, 224, 232],
    brand: [255, 138, 61], // CFF orange
    paper: [255, 255, 255],
  };

  function setFill(doc, rgb)   { doc.setFillColor(rgb[0], rgb[1], rgb[2]); }
  function setStroke(doc, rgb) { doc.setDrawColor(rgb[0], rgb[1], rgb[2]); }
  function setText(doc, rgb)   { doc.setTextColor(rgb[0], rgb[1], rgb[2]); }

  function header(doc, invoice) {
    // Brand mark
    setFill(doc, COLORS.brand);
    doc.rect(40, 40, 36, 36, 'F');
    setText(doc, COLORS.paper);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.text('CF', 58, 63, { align: 'center' });

    setText(doc, COLORS.ink);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.text('FIELD-FLOW', 86, 58);
    setText(doc, COLORS.muted);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text('Contractor Services · Macon, GA', 86, 71);

    // Invoice meta (right side)
    setText(doc, COLORS.ink);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(22);
    doc.text('INVOICE', 555, 58, { align: 'right' });
    setText(doc, COLORS.muted);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    const issued = new Date(invoice.generated_at);
    doc.text(`Job ${invoice.job_id}`, 555, 71, { align: 'right' });
    doc.text(`Issued ${issued.toLocaleDateString()}`, 555, 84, { align: 'right' });

    setStroke(doc, COLORS.rule);
    doc.setLineWidth(0.6);
    doc.line(40, 100, 555, 100);
  }

  function billBlocks(doc, invoice, contractor) {
    let y = 124;
    setText(doc, COLORS.muted);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('BILL TO', 40, y);
    doc.text('PERFORMED BY', 320, y);

    y += 14;
    setText(doc, COLORS.ink);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(invoice.client?.name || '', 40, y);
    doc.text(contractor?.contractor || invoice.contractor || '', 320, y);

    y += 14;
    setText(doc, COLORS.muted);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    if (invoice.client?.address) {
      const addrLines = doc.splitTextToSize(invoice.client.address, 240);
      doc.text(addrLines, 40, y);
    }
    if (contractor?.trade) {
      doc.text(contractor.trade, 320, y);
    }
    if (invoice.client?.phone) {
      doc.text(invoice.client.phone, 40, y + 14);
    }
  }

  function description(doc, invoice, startY) {
    let y = startY;
    setText(doc, COLORS.muted);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('JOB DESCRIPTION', 40, y);
    y += 14;
    setText(doc, COLORS.ink);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    const lines = doc.splitTextToSize(invoice.description || '', 515);
    doc.text(lines, 40, y);
    return y + lines.length * 12 + 6;
  }

  function lineItems(doc, invoice, startY) {
    const COL_DESC = 40, COL_QTY = 360, COL_UNIT = 430, COL_TOTAL = 555;
    let y = startY;

    setStroke(doc, COLORS.rule);
    doc.setLineWidth(0.6);
    doc.line(40, y, 555, y);
    y += 16;

    setText(doc, COLORS.muted);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('DESCRIPTION', COL_DESC, y);
    doc.text('QTY', COL_QTY, y, { align: 'right' });
    doc.text('UNIT PRICE', COL_UNIT, y, { align: 'right' });
    doc.text('LINE TOTAL', COL_TOTAL, y, { align: 'right' });
    y += 6;
    doc.line(40, y, 555, y);
    y += 16;

    setText(doc, COLORS.ink);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);

    // Labor line first
    doc.text('Labor (fixed)', COL_DESC, y);
    doc.text('1', COL_QTY, y, { align: 'right' });
    doc.text(fmt$(invoice.labor), COL_UNIT, y, { align: 'right' });
    doc.text(fmt$(invoice.labor), COL_TOTAL, y, { align: 'right' });
    y += 16;

    for (const li of (invoice.line_items || [])) {
      // Wrap long material descriptions
      const desc = doc.splitTextToSize(li.description || li.sku, 300);
      doc.text(desc, COL_DESC, y);
      doc.text(String(li.qty), COL_QTY, y, { align: 'right' });
      doc.text(fmt$(li.unit_price), COL_UNIT, y, { align: 'right' });
      doc.text(fmt$(li.line_total), COL_TOTAL, y, { align: 'right' });
      y += 16 + (desc.length - 1) * 12;
      if (y > 700) {
        doc.addPage();
        y = 60;
      }
    }

    setStroke(doc, COLORS.rule);
    doc.line(40, y, 555, y);
    return y + 18;
  }

  function totalsBlock(doc, invoice, startY) {
    let y = startY;
    const LBL = 430, VAL = 555;
    setText(doc, COLORS.muted);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);

    doc.text('Subtotal labor', LBL, y, { align: 'right' });
    setText(doc, COLORS.ink);
    doc.text(fmt$(invoice.labor), VAL, y, { align: 'right' });
    y += 14;

    setText(doc, COLORS.muted);
    doc.text('Subtotal materials', LBL, y, { align: 'right' });
    setText(doc, COLORS.ink);
    doc.text(fmt$(invoice.materials_total), VAL, y, { align: 'right' });
    y += 18;

    setStroke(doc, COLORS.ink);
    doc.setLineWidth(0.8);
    doc.line(370, y, 555, y);
    y += 16;

    setText(doc, COLORS.ink);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text('TOTAL DUE', LBL, y, { align: 'right' });
    setFill(doc, COLORS.brand);
    setText(doc, COLORS.brand);
    doc.text(fmt$(invoice.total), VAL, y, { align: 'right' });
    y += 26;

    if (invoice.time_worked_ms) {
      setText(doc, COLORS.muted);
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(9);
      doc.text(`Time on site: ${formatDuration(invoice.time_worked_ms)}`, 555, y, { align: 'right' });
      y += 14;
    }
    return y;
  }

  function footer(doc) {
    const h = doc.internal.pageSize.getHeight();
    setStroke(doc, COLORS.rule);
    doc.setLineWidth(0.4);
    doc.line(40, h - 50, 555, h - 50);
    setText(doc, COLORS.muted);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9);
    doc.text('Thank you for your business. Payment due within 30 days.', 40, h - 34);
    doc.setFont('helvetica', 'normal');
    doc.text('Field-Flow · prototype invoice', 555, h - 34, { align: 'right' });
  }

  function photosAppendix(doc, job) {
    const photos = (job?.photos || []);
    if (photos.length === 0) return;
    photos.forEach((p, i) => {
      doc.addPage();
      const pageW = doc.internal.pageSize.getWidth();
      setText(doc, COLORS.ink);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(14);
      doc.text(`Photo ${i + 1} of ${photos.length}`, 40, 60);
      setText(doc, COLORS.muted);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      if (p.caption) doc.text(p.caption, 40, 78);
      const taken = p.taken_at ? new Date(p.taken_at).toLocaleString() : '';
      if (taken) doc.text(taken, 40, 92);
      try {
        // jsPDF infers format from dataURL prefix. We compress to JPEG in
        // photos.js so this is consistent.
        const maxW = pageW - 80;
        const maxH = 600;
        // We don't know the embedded image's pixel dimensions without
        // re-decoding; hardcode an aspect that matches our 800px compressor
        // (most phone shots land at 4:3, giving ~600x450 on the page).
        doc.addImage(p.data_url, 'JPEG', 40, 110, Math.min(maxW, 480), Math.min(maxH, 360));
      } catch (e) {
        setText(doc, [200, 60, 60]);
        doc.text('[Photo could not be embedded]', 40, 130);
      }
    });
  }

  /* ---------------- public API ---------------- */

  /**
   * Generate and trigger download of a branded invoice PDF.
   * @param {object} invoice    Invoice record from state.invoices
   * @param {object} job        Original job (for photos appendix)
   * @param {object} contractor { contractor, trade } for "performed by" block
   */
  async function generateInvoicePDF(invoice, job, contractor) {
    const JsPDF = await loadJsPDF();
    const doc = new JsPDF({ unit: 'pt', format: 'letter' });

    header(doc, invoice);
    billBlocks(doc, invoice, contractor || {});
    let y = description(doc, invoice, 200);
    y = lineItems(doc, invoice, y + 6);
    totalsBlock(doc, invoice, y + 6);
    footer(doc);
    photosAppendix(doc, job);

    const filename = `${invoice.job_id || 'invoice'}-invoice.pdf`;
    doc.save(filename);
    return filename;
  }

  CFF.pdf = { generateInvoicePDF, loadJsPDF };
})();
