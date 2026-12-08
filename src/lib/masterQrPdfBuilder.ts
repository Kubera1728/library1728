/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { jsPDF } from 'jspdf';
import type { Library } from '../types/database.ts';
import {
  compareSeatCodesAsc,
  formatSeatBadgeNumber,
  normalizeSeatLabel,
} from './seatQrGenerator.ts';

export interface BuildMasterQrPdfParams {
  library: Pick<Library, 'id' | 'name' | 'location' | 'total_seats'>;
  seatLabels?: string[];
  renderSeatPng: (seatLabel: string) => Promise<string | Uint8Array> | string | Uint8Array;
  batchSize?: number;
}

export function buildCanonicalSeatLabels(
  totalSeatsInput: number,
  extraSeatLabels: string[] = []
): string[] {
  const totalSeats = Math.max(1, Number(totalSeatsInput) || 1);
  const seatSet = new Set<string>();
  for (let i = 1; i <= totalSeats; i++) {
    seatSet.add(`A-${i}`);
  }
  for (const raw of extraSeatLabels) {
    const clean = normalizeSeatLabel(raw);
    if (clean) seatSet.add(clean);
  }
  return Array.from(seatSet).sort(compareSeatCodesAsc);
}

/**
 * Shared A4 Master QR PDF builder (runs identically in Browser and Node/Google Cloud Run).
 * Pre-renders Center Number Badge QR images in bounded batches to prevent memory/CPU spikes.
 */
export async function buildMasterQrPdfDocument({
  library,
  seatLabels: providedLabels,
  renderSeatPng,
  batchSize = 12,
}: BuildMasterQrPdfParams): Promise<{ doc: jsPDF; seatLabels: string[]; filename: string }> {
  const seatLabels =
    providedLabels && providedLabels.length > 0
      ? Array.from(new Set(providedLabels.map(normalizeSeatLabel).filter(Boolean))).sort(
          compareSeatCodesAsc
        )
      : buildCanonicalSeatLabels(library.total_seats);

  const totalCards = Math.max(1, seatLabels.length);
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = 210;
  const pageHeight = 297;
  const marginX = 6;
  const headerBandH = 11.5;
  const gridStartY = 13.5;
  const gridBottomY = 290.5;

  const cols = 3;
  const rows = 4;
  const perPage = cols * rows; // 12 QR cards per page (3x4)
  const gapX = 3;
  const gapY = 3;
  const cardW = (pageWidth - marginX * 2 - gapX * (cols - 1)) / cols; // 64mm
  const cardH = (gridBottomY - gridStartY - gapY * (rows - 1)) / rows; // 67mm
  const totalPages = Math.ceil(totalCards / perPage);

  // Batch-generate Level-H Center Number Badge QR PNGs to avoid unbounded concurrent spikes
  const qrImages: (string | Uint8Array)[] = new Array(totalCards);
  const safeBatch = Math.max(1, batchSize);
  for (let i = 0; i < totalCards; i += safeBatch) {
    const chunk = seatLabels.slice(i, i + safeBatch);
    const rendered = await Promise.all(chunk.map((seat) => Promise.resolve(renderSeatPng(seat))));
    for (let j = 0; j < rendered.length; j++) {
      qrImages[i + j] = rendered[j];
    }
    if (typeof setTimeout === 'function' && i + safeBatch < totalCards) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const firstSeat = seatLabels[0] || 'A-1';
  const lastSeat = seatLabels[seatLabels.length - 1] || `A-${totalCards}`;
  const libName = (library.name || 'Study Library').trim();
  const libLocation = (library.location || 'Study Hall').trim();

  for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
    if (pageIdx > 0) doc.addPage();

    // Compact Branded A4 Header to maximize printable sticker area
    doc.setFillColor(28, 176, 246);
    doc.rect(0, 0, pageWidth, headerBandH, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text(`${libName} — Master Seat QR Sheet`, marginX, 5.3);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.text(
      `${libLocation} | Seats ${firstSeat}–${lastSeat} (${totalCards} Desks · Level-H) | ${new Date().toLocaleDateString('en-IN')}`,
      marginX,
      9.4
    );

    const startIdx = pageIdx * perPage;
    const endIdx = Math.min(totalCards, startIdx + perPage);

    for (let idx = startIdx; idx < endIdx; idx++) {
      const localIdx = idx - startIdx;
      const col = localIdx % cols;
      const row = Math.floor(localIdx / cols);
      const x = marginX + col * (cardW + gapX);
      const y = gridStartY + row * (cardH + gapY);

      const seatLabel = seatLabels[idx];
      const badgeNum = formatSeatBadgeNumber(seatLabel);
      const qrImage = qrImages[idx];

      // Clean light-grey card cut outline with safe margin around QR
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.35);
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(x, y, cardW, cardH, 2.2, 2.2, 'FD');

      // Compact seat header ribbon with centered title & badge chip
      doc.setFillColor(241, 245, 249);
      doc.roundedRect(x + 1.4, y + 1.4, cardW - 2.8, 7.0, 1.5, 1.5, 'F');
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.2);
      doc.text(`SEAT ${seatLabel}`, x + cardW / 2 - 4.2, y + 6.1, { align: 'center' });

      // Dark #XX badge indicator on right of header ribbon
      doc.setFillColor(15, 23, 42);
      doc.roundedRect(x + cardW - 12.2, y + 2.3, 9.4, 5.2, 1.2, 1.2, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.text(`#${badgeNum}`, x + cardW - 7.5, y + 5.9, { align: 'center' });

      // Maximized Center-Number-Badge QR image (50mm x 50mm with >=7mm side cut clearance)
      const qrSize = 50;
      const qrX = x + (cardW - qrSize) / 2;
      const qrY = y + 9.0;
      doc.addImage(qrImage, 'PNG', qrX, qrY, qrSize, qrSize, `qr_${seatLabel}`, 'FAST');

      // Compact footer captions
      doc.setTextColor(51, 65, 85);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      const shortLib = libName.length > 30 ? `${libName.slice(0, 28)}..` : libName;
      doc.text(shortLib, x + cardW / 2, y + cardH - 4.8, { align: 'center' });

      doc.setTextColor(100, 116, 139);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.8);
      doc.text('Scan with Phone Camera or Eka Scanner', x + cardW / 2, y + cardH - 2.0, {
        align: 'center',
      });
    }

    // Compact page footer
    doc.setTextColor(148, 163, 184);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text(
      `Eka QR Attendance System · Level-H Center Badge · Page ${pageIdx + 1} of ${totalPages}`,
      pageWidth / 2,
      pageHeight - 2.8,
      { align: 'center' }
    );
  }

  const safeSlug = libName.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'Library';
  return {
    doc,
    seatLabels,
    filename: `${safeSlug}-Master-QR-Codes.pdf`,
  };
}

export interface MultiLibraryQrBatch {
  library: Pick<Library, 'id' | 'name' | 'location' | 'total_seats'>;
  seatLabels?: string[];
}

export interface MultiLibraryBulkQrPdfParams {
  batches: MultiLibraryQrBatch[];
  renderSeatPng: (
    libraryId: string,
    seatLabel: string
  ) => Promise<string | Uint8Array> | string | Uint8Array;
  batchSize?: number;
  onProgress?: (completed: number, total: number) => void;
}

export interface MultiLibraryBulkQrPdfResult {
  doc: jsPDF;
  filename: string;
  totalLibraries: number;
  totalSeats: number;
  totalPages: number;
  separatePages: number;
  pagesSaved: number;
}

interface PackedBulkQrItem {
  batchIndex: number;
  libraryId: string;
  libraryName: string;
  shortLibName: string;
  seatLabel: string;
  badgeNum: string;
  batchSeatRangeLabel: string;
  isBatchStart: boolean;
  isBatchEnd: boolean;
}

interface BatchColorTheme {
  accentRgb: [number, number, number];
  tintRgb: [number, number, number];
  borderRgb: [number, number, number];
}

const BULK_BATCH_THEMES: BatchColorTheme[] = [
  { accentRgb: [24, 153, 214], tintRgb: [239, 248, 255], borderRgb: [147, 197, 253] }, // Sky Blue
  { accentRgb: [70, 163, 2], tintRgb: [240, 253, 244], borderRgb: [134, 239, 172] }, // Emerald
  { accentRgb: [147, 51, 234], tintRgb: [250, 245, 255], borderRgb: [216, 180, 254] }, // Purple
  { accentRgb: [234, 88, 12], tintRgb: [255, 247, 237], borderRgb: [253, 186, 116] }, // Orange
  { accentRgb: [13, 148, 136], tintRgb: [240, 253, 250], borderRgb: [153, 246, 228] }, // Teal
  { accentRgb: [225, 29, 72], tintRgb: [255, 241, 242], borderRgb: [253, 164, 175] }, // Rose
];

function sanitizePdfAsciiText(raw: string): string {
  return (raw || '')
    .replace(/ā/g, 'a')
    .replace(/Ā/g, 'A')
    .replace(/[^\x20-\x7E\u2022\u2013\u2014\u00B7]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getCompactLibraryLabel(fullName: string): string {
  const clean = sanitizePdfAsciiText(fullName) || 'Library';
  const stripped = clean
    .replace(/\s+(study\s+hall|study\s+center|study\s+centre|library|reading\s+room)$/i, '')
    .trim();
  const base = stripped || clean;
  return base.length > 15 ? `${base.slice(0, 14)}.` : base;
}

function formatBatchSeatRangeText(seatLabels: string[]): string {
  if (seatLabels.length === 0) return 'Seats 1-1';
  const first = seatLabels[0];
  const last = seatLabels[seatLabels.length - 1];
  const firstMatch = first.match(/^([A-Z]+)-(\d+)$/);
  const lastMatch = last.match(/^([A-Z]+)-(\d+)$/);
  if (firstMatch && lastMatch && firstMatch[1] === lastMatch[1]) {
    return `Seats ${firstMatch[2]}-${lastMatch[2]}`;
  }
  return `Seats ${first} to ${last}`;
}

/**
 * Generates a single continuous multi-library A4 QR PDF by sequentially packing
 * universal URL QR stickers (12 per page, 3x4) across pages to minimize wasted paper,
 * with clear library section dividers and per-sticker library + seat labels.
 */
export async function buildMultiLibraryBulkQrPdfDocument({
  batches,
  renderSeatPng,
  batchSize = 12,
  onProgress,
}: MultiLibraryBulkQrPdfParams): Promise<MultiLibraryBulkQrPdfResult> {
  const validBatches = batches.filter((b) => b.library && b.library.id);
  if (validBatches.length === 0) {
    throw new Error('Select at least one library to generate a bulk QR PDF.');
  }

  const packedItems: PackedBulkQrItem[] = [];
  let separatePages = 0;

  validBatches.forEach((batch, batchIndex) => {
    const rawLabels =
      batch.seatLabels && batch.seatLabels.length > 0
        ? Array.from(new Set(batch.seatLabels.map(normalizeSeatLabel).filter(Boolean))).sort(
            compareSeatCodesAsc
          )
        : buildCanonicalSeatLabels(batch.library.total_seats || 50);

    const safeLabels = rawLabels.length > 0 ? rawLabels : ['A-1'];
    separatePages += Math.ceil(safeLabels.length / 12);

    const libName = sanitizePdfAsciiText(batch.library.name || 'Study Library');
    const shortLibName = getCompactLibraryLabel(libName);
    const seatRangeLabel = formatBatchSeatRangeText(safeLabels);

    safeLabels.forEach((seatLabel, seatIdx) => {
      packedItems.push({
        batchIndex,
        libraryId: batch.library.id,
        libraryName: libName,
        shortLibName,
        seatLabel,
        badgeNum: formatSeatBadgeNumber(seatLabel),
        batchSeatRangeLabel: seatRangeLabel,
        isBatchStart: seatIdx === 0,
        isBatchEnd: seatIdx === safeLabels.length - 1,
      });
    });
  });

  const totalSeats = packedItems.length;
  const cols = 3;
  const rows = 4;
  const perPage = cols * rows; // 12 stickers per A4 sheet
  const totalPages = Math.max(1, Math.ceil(totalSeats / perPage));
  const pagesSaved = Math.max(0, separatePages - totalPages);

  // Batch-generate universal URL Level-H Center-Badge QR PNGs with UI thread yields
  const qrImages: (string | Uint8Array)[] = new Array(totalSeats);
  const safeBatch = Math.max(1, batchSize);
  let completed = 0;
  onProgress?.(0, totalSeats);

  for (let i = 0; i < totalSeats; i += safeBatch) {
    const chunk = packedItems.slice(i, i + safeBatch);
    const rendered = await Promise.all(
      chunk.map((item) => Promise.resolve(renderSeatPng(item.libraryId, item.seatLabel)))
    );
    for (let j = 0; j < rendered.length; j++) {
      qrImages[i + j] = rendered[j];
    }
    completed += rendered.length;
    onProgress?.(completed, totalSeats);
    if (typeof setTimeout === 'function' && i + safeBatch < totalSeats) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = 210;
  const pageHeight = 297;
  const marginX = 6;
  const headerBandH = 11.5;
  const gridStartY = 13.5;
  const gapX = 3;
  const gapY = 2.5;
  const cardW = (pageWidth - marginX * 2 - gapX * (cols - 1)) / cols; // 64mm
  const cardH = 62.5;
  const dividerHeight = 5.2;
  const dividerGap = 1.2;

  for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
    if (pageIdx > 0) doc.addPage();

    const startIdx = pageIdx * perPage;
    const endIdx = Math.min(totalSeats, startIdx + perPage);
    const pageItems = packedItems.slice(startIdx, endIdx);

    // Summarize libraries present on this page for the page header
    const pageSummaries: string[] = [];
    const seenBatchOnPage = new Map<number, { name: string; firstSeat: string; lastSeat: string }>();
    for (const item of pageItems) {
      const existing = seenBatchOnPage.get(item.batchIndex);
      if (!existing) {
        seenBatchOnPage.set(item.batchIndex, {
          name: item.shortLibName,
          firstSeat: item.seatLabel,
          lastSeat: item.seatLabel,
        });
      } else {
        existing.lastSeat = item.seatLabel;
      }
    }
    for (const entry of seenBatchOnPage.values()) {
      pageSummaries.push(
        entry.firstSeat === entry.lastSeat
          ? `${entry.name} (${entry.firstSeat})`
          : `${entry.name} (${entry.firstSeat} to ${entry.lastSeat})`
      );
    }

    // Compact Branded Multi-Library Header
    doc.setFillColor(28, 176, 246);
    doc.rect(0, 0, pageWidth, headerBandH, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.0);
    doc.text(
      `Eka Multi-Library Bulk QR Sheet (${validBatches.length} Libraries · ${totalSeats} Desks)`,
      marginX,
      5.2
    );
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    const pageSubText = sanitizePdfAsciiText(
      `On Page ${pageIdx + 1}: ${pageSummaries.join('  |  ')}`
    );
    const clippedSubText =
      pageSubText.length > 108 ? `${pageSubText.slice(0, 106)}..` : pageSubText;
    doc.text(clippedSubText, marginX, 9.3);

    // Count how many rows on this page require an inline section divider strip
    const rowNeedsDivider: boolean[] = [false, false, false, false];
    let dividerCountOnPage = 0;
    for (let r = 0; r < rows; r++) {
      const rowStart = r * cols;
      if (rowStart >= pageItems.length) break;
      const rowSlice = pageItems.slice(rowStart, Math.min(pageItems.length, rowStart + cols));
      if (rowSlice.some((it) => it.isBatchStart)) {
        rowNeedsDivider[r] = true;
        dividerCountOnPage++;
      }
    }

    // Keep total vertical usage <= 278mm even if 3+ libraries start on the same page
    const effectiveDividerH = dividerCountOnPage > 2 ? 4.4 : dividerHeight;
    const effectiveDividerGap = dividerCountOnPage > 2 ? 0.8 : dividerGap;

    let curY = gridStartY;

    for (let r = 0; r < rows; r++) {
      const rowStart = r * cols;
      if (rowStart >= pageItems.length) break;
      const rowItems = pageItems.slice(rowStart, Math.min(pageItems.length, rowStart + cols));

      if (rowNeedsDivider[r]) {
        const col0Item = rowItems[0];

        if (col0Item.isBatchStart && rowItems.every((it) => it.batchIndex === col0Item.batchIndex)) {
          // Full-width Section Divider Banner for a library starting cleanly at column 0
          const theme = BULK_BATCH_THEMES[col0Item.batchIndex % BULK_BATCH_THEMES.length];
          doc.setFillColor(...theme.tintRgb);
          doc.setDrawColor(...theme.borderRgb);
          doc.setLineWidth(0.45);
          doc.roundedRect(
            marginX,
            curY,
            pageWidth - marginX * 2,
            effectiveDividerH,
            1.4,
            1.4,
            'FD'
          );

          doc.setFillColor(...theme.accentRgb);
          doc.roundedRect(marginX + 1.0, curY + 0.9, 2.2, effectiveDividerH - 1.8, 0.8, 0.8, 'F');

          doc.setTextColor(...theme.accentRgb);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7.6);
          const bannerLabel = `--- ${col0Item.libraryName} (${col0Item.batchSeatRangeLabel}) ---`;
          const clippedBanner =
            bannerLabel.length > 78 ? `${bannerLabel.slice(0, 75)}.. ---` : bannerLabel;
          doc.text(clippedBanner, pageWidth / 2, curY + effectiveDividerH * 0.68, {
            align: 'center',
          });
        } else {
          // Split Section Divider Banner when a library transitions mid-row (e.g. Col 0-1 old, Col 2 new)
          let segStartCol = 0;
          while (segStartCol < rowItems.length) {
            const segItem = rowItems[segStartCol];
            let segEndCol = segStartCol;
            while (
              segEndCol + 1 < rowItems.length &&
              rowItems[segEndCol + 1].batchIndex === segItem.batchIndex
            ) {
              segEndCol++;
            }

            const segX = marginX + segStartCol * (cardW + gapX);
            const segSpan = segEndCol - segStartCol + 1;
            const segW = segSpan * cardW + (segSpan - 1) * gapX;
            const theme = BULK_BATCH_THEMES[segItem.batchIndex % BULK_BATCH_THEMES.length];

            if (segItem.isBatchStart) {
              doc.setFillColor(...theme.tintRgb);
              doc.setDrawColor(...theme.accentRgb);
              doc.setLineWidth(0.5);
              doc.roundedRect(segX, curY, segW, effectiveDividerH, 1.4, 1.4, 'FD');

              doc.setTextColor(...theme.accentRgb);
              doc.setFont('helvetica', 'bold');
              const maxChars = segSpan === 1 ? 30 : 58;
              const rawText = `--- ${segItem.libraryName} (${segItem.batchSeatRangeLabel}) ---`;
              const displayText =
                rawText.length > maxChars
                  ? `--- ${segItem.shortLibName} (${segItem.batchSeatRangeLabel}) ---`
                  : rawText;
              const finalDisplay =
                displayText.length > maxChars + 4
                  ? `${displayText.slice(0, maxChars)}.. ---`
                  : displayText;
              doc.setFontSize(segSpan === 1 ? 6.4 : 7.3);
              doc.text(finalDisplay, segX + segW / 2, curY + effectiveDividerH * 0.68, {
                align: 'center',
              });
            } else {
              doc.setFillColor(248, 250, 252);
              doc.setDrawColor(203, 213, 225);
              doc.setLineWidth(0.3);
              doc.roundedRect(segX, curY, segW, effectiveDividerH, 1.4, 1.4, 'FD');
              doc.setTextColor(100, 116, 139);
              doc.setFont('helvetica', 'bold');
              doc.setFontSize(6.6);
              const contLabel = `${segItem.libraryName} (cont.)`;
              const maxCont = segSpan === 1 ? 26 : 52;
              const clippedCont =
                contLabel.length > maxCont ? `${segItem.shortLibName} (cont.)` : contLabel;
              doc.text(clippedCont, segX + segW / 2, curY + effectiveDividerH * 0.68, {
                align: 'center',
              });
            }

            // Draw a bold vertical cut-line between adjacent libraries on the same row
            if (segEndCol + 1 < rowItems.length) {
              const cutX = marginX + (segEndCol + 1) * cardW + segEndCol * gapX + gapX / 2;
              doc.setDrawColor(100, 116, 139);
              doc.setLineWidth(0.45);
              const cutTop = curY;
              const cutBottom = curY + effectiveDividerH + effectiveDividerGap + cardH;
              for (let dy = cutTop; dy < cutBottom; dy += 3.2) {
                doc.line(cutX, dy, cutX, Math.min(dy + 1.8, cutBottom));
              }
            }

            segStartCol = segEndCol + 1;
          }
        }

        curY += effectiveDividerH + effectiveDividerGap;
      }

      // Draw up to 3 QR sticker cards in this row
      for (let col = 0; col < rowItems.length; col++) {
        const globalIdx = startIdx + rowStart + col;
        const item = rowItems[col];
        const qrImage = qrImages[globalIdx];
        const theme = BULK_BATCH_THEMES[item.batchIndex % BULK_BATCH_THEMES.length];

        const x = marginX + col * (cardW + gapX);
        const y = curY;

        // Cut border outline with color-coded subtle library accent
        doc.setDrawColor(...(item.isBatchStart ? theme.accentRgb : theme.borderRgb));
        doc.setLineWidth(item.isBatchStart ? 0.55 : 0.35);
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(x, y, cardW, cardH, 2.2, 2.2, 'FD');

        // Color-tinted Top Header Ribbon: "[ShortLib] • [Seat]" + "#XX" badge
        doc.setFillColor(...theme.tintRgb);
        doc.roundedRect(x + 1.3, y + 1.3, cardW - 2.6, 6.4, 1.4, 1.4, 'F');

        doc.setTextColor(15, 23, 42);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.4);
        const topLabel = `${item.shortLibName} • ${item.seatLabel}`;
        const clippedTop = topLabel.length > 22 ? `${topLabel.slice(0, 20)}..` : topLabel;
        doc.text(clippedTop, x + 3.0, y + 5.6);

        // High-contrast #XX badge chip on the right of the ribbon
        doc.setFillColor(...theme.accentRgb);
        doc.roundedRect(x + cardW - 11.4, y + 2.0, 8.8, 5.0, 1.2, 1.2, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.9);
        doc.text(`#${item.badgeNum}`, x + cardW - 7.0, y + 5.4, { align: 'center' });

        // Encrypted Level-H Center-Number-Badge QR Image
        const qrSize = 46.0;
        const qrX = x + (cardW - qrSize) / 2;
        const qrY = y + 8.3;
        doc.addImage(
          qrImage,
          'PNG',
          qrX,
          qrY,
          qrSize,
          qrSize,
          `qr_${item.batchIndex}_${item.seatLabel}`,
          'FAST'
        );

        // Clear Library Name + Seat Number footer directly below QR
        doc.setTextColor(15, 23, 42);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.1);
        const bottomLabel = `${item.libraryName} • ${item.seatLabel}`;
        const clippedBottom =
          bottomLabel.length > 31
            ? `${item.shortLibName} • ${item.seatLabel}`
            : bottomLabel;
        doc.text(clippedBottom, x + cardW / 2, y + cardH - 4.7, { align: 'center' });

        doc.setTextColor(100, 116, 139);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(5.4);
        doc.text('Scan with Phone Camera or Eka Scanner', x + cardW / 2, y + cardH - 1.9, {
          align: 'center',
        });
      }

      curY += cardH + gapY;
    }

    // Compact page footer
    doc.setTextColor(148, 163, 184);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.text(
      `Eka Multi-Library Bulk QR System · Universal Level-H · Page ${pageIdx + 1} of ${totalPages}` +
        (pagesSaved > 0 ? ` · Saved ${pagesSaved} A4 Sheet${pagesSaved > 1 ? 's' : ''}` : ''),
      pageWidth / 2,
      pageHeight - 2.6,
      { align: 'center' }
    );
  }

  return {
    doc,
    filename: `Eka-Bulk-QR-${validBatches.length}-Libraries-${totalSeats}-Seats.pdf`,
    totalLibraries: validBatches.length,
    totalSeats,
    totalPages,
    separatePages,
    pagesSaved,
  };
}

