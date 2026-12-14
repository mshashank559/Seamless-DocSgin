import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { PDFDocument, rgb, StandardFonts } = require('../apps/web_app/node_modules/pdf-lib/dist/pdf-lib.js');
const pako = require('../apps/web_app/node_modules/pako/dist/pako.cjs.js');

async function testSearchablePdfExport() {
  console.log('--- TEST: Browser OCR Searchable PDF Invisible Layer Generation ---');

  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([600, 800]);

  const mockOcrResult = {
    fullText: 'TOTAL BALANCE DUE: $450.00\nACCOUNT: 987654321',
    confidence: 96,
    words: [
      { text: 'TOTAL', confidence: 98, bbox: { x0: 50, y0: 100, x1: 120, y1: 130 } },
      { text: 'BALANCE', confidence: 97, bbox: { x0: 130, y0: 100, x1: 230, y1: 130 } },
      { text: 'DUE:', confidence: 95, bbox: { x0: 240, y0: 100, x1: 300, y1: 130 } },
      { text: '$450.00', confidence: 99, bbox: { x0: 320, y0: 100, x1: 420, y1: 130 } },
      { text: 'ACCOUNT:', confidence: 96, bbox: { x0: 50, y0: 150, x1: 160, y1: 180 } },
      { text: '987654321', confidence: 99, bbox: { x0: 170, y0: 150, x1: 290, y1: 180 } },
    ]
  };

  const imageWidthPx = 1200;
  const imageHeightPx = 1600;
  const pageWidthPt = 600;
  const pageHeightPt = 800;

  const scaleX = pageWidthPt / imageWidthPx;
  const scaleY = pageHeightPt / imageHeightPx;

  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

  for (const word of mockOcrResult.words) {
    const pdfX = word.bbox.x0 * scaleX;
    const pdfY = pageHeightPt - (word.bbox.y1 * scaleY);
    const boxHeight = (word.bbox.y1 - word.bbox.y0) * scaleY;
    const fontSize = Math.max(8, Math.min(24, Math.round(boxHeight)));

    page.drawText(word.text, {
      x: pdfX,
      y: pdfY,
      size: fontSize,
      font,
      opacity: 0.001,
      color: rgb(0, 0, 0),
    });
  }

  const searchablePdfBytes = await pdfDoc.save();
  console.log(`Generated Searchable PDF size: ${searchablePdfBytes.length} bytes`);

  // Decompress streams to verify hex encoded text existence
  const reopenedDoc = await PDFDocument.load(searchablePdfBytes);
  const reopenedPage = reopenedDoc.getPages()[0];
  const { Contents } = reopenedPage.node.normalizedEntries();
  const arr = Contents.asArray ? Contents.asArray() : [Contents];

  let fullStreamText = '';
  for (const ref of arr) {
    const stream = reopenedDoc.context.lookup(ref);
    if (stream && stream.getContents) {
      try {
        const dec = pako.inflate(stream.getContents());
        fullStreamText += new TextDecoder('latin1').decode(dec) + '\n';
      } catch (e) {
        fullStreamText += new TextDecoder('latin1').decode(stream.getContents()) + '\n';
      }
    }
  }

  // Hex representation of 'TOTAL': 544F54414C
  const hexTotal = Buffer.from('TOTAL').toString('hex').toUpperCase();
  const hexBalance = Buffer.from('BALANCE').toString('hex').toUpperCase();

  const hasTotal = fullStreamText.includes(hexTotal) || fullStreamText.includes('TOTAL');
  const hasBalance = fullStreamText.includes(hexBalance) || fullStreamText.includes('BALANCE');

  console.log(`Decompressed content stream contains 'TOTAL' (hex ${hexTotal}): ${hasTotal}`);
  console.log(`Decompressed content stream contains 'BALANCE' (hex ${hexBalance}): ${hasBalance}`);

  if (hasTotal && hasBalance) {
    console.log('>>> BROWSER SEARCHABLE PDF TEST PASSED <<<');
  } else {
    console.error('>>> TEST FAILED: Text layer missing <<<');
    process.exit(1);
  }
}

testSearchablePdfExport().catch(err => {
  console.error('OCR test error:', err);
  process.exit(1);
});
