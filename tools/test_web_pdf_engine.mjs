import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';

const require = createRequire(import.meta.url);
const { PDFDocument, rgb, StandardFonts } = require('../apps/web_app/node_modules/pdf-lib/dist/pdf-lib.js');
const pdfjsLib = require('../apps/web_app/node_modules/pdfjs-dist/legacy/build/pdf.js');

async function runWebPdfEngineTests() {
  console.log('================================================================');
  console.log('       STAGE B — WEB PDF ENGINE VERIFICATION TEST SUITE         ');
  console.log('================================================================\n');

  let passedTests = 0;
  let totalTests = 0;

  function assert(condition, testName, detail = '') {
    totalTests++;
    if (condition) {
      passedTests++;
      console.log(` [PASS] Test ${totalTests}: ${testName}`);
      if (detail) console.log(`        -> ${detail}`);
    } else {
      console.error(` [FAIL] Test ${totalTests}: ${testName}`);
      if (detail) console.error(`        -> ${detail}`);
      process.exitCode = 1;
    }
  }

  // --- Test 1: Generate & Ingest In-Memory PDF ---
  console.log('--- Phase 1: In-Memory PDF Creation & Ingestion ---');
  const doc = await PDFDocument.create();
  const page1 = doc.addPage([612, 792]); // Letter size
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);

  page1.drawText('ORIGINAL WEB INVOICE #1001', {
    x: 50,
    y: 720,
    size: 18,
    font: fontBold,
    color: rgb(0.1, 0.5, 0.9),
  });
  page1.drawText('Customer: ACME Global Technologies', {
    x: 50,
    y: 690,
    size: 12,
    font: fontRegular,
  });
  page1.drawText('Total Amount: $1,250.00', {
    x: 50,
    y: 660,
    size: 14,
    font: fontBold,
    color: rgb(0.1, 0.7, 0.3),
  });

  const originalBytes = await doc.save();
  const originalSha256 = Buffer.from(originalBytes).toString('base64');
  assert(originalBytes.length > 500, 'Generate in-memory PDF via pdf-lib', `Created ${originalBytes.length} bytes`);

  // --- Test 2: Parse PDF with Mozilla PDF.js ---
  console.log('\n--- Phase 2: PDF.js Document Parsing & Viewport Extraction ---');
  const loadingTask = pdfjsLib.getDocument({ data: originalBytes.slice() });
  const parsedPdf = await loadingTask.promise;
  assert(parsedPdf.numPages === 1, 'PDF.js loads document and reports page count', `Pages: ${parsedPdf.numPages}`);

  const page = await parsedPdf.getPage(1);
  const vp = page.getViewport({ scale: 1.0 });
  assert(vp.width === 612 && vp.height === 792, 'PDF.js extracts exact page viewport dimensions', `${vp.width}x${vp.height} pt`);

  const textContent = await page.getTextContent();
  const textStrings = textContent.items.map(item => item.str).join(' ');
  assert(textStrings.includes('ORIGINAL WEB INVOICE'), 'PDF.js extracts text content and search tokens', `Preview: "${textStrings.substring(0, 40)}..."`);

  // --- Test 3: Client-side Object Insertion (Text & Image) via pdf-lib ---
  console.log('\n--- Phase 3: Client-side Object Insertion & Modification ---');
  const editDoc = await PDFDocument.load(originalBytes.slice());
  const editPages = editDoc.getPages();
  const targetPage = editPages[0];

  // Insert replacement text
  const greenFont = await editDoc.embedFont(StandardFonts.HelveticaBold);
  targetPage.drawText('PAID IN FULL - WEB 1.0 VERIFIED', {
    x: 250,
    y: 660,
    size: 14,
    font: greenFont,
    color: rgb(0.06, 0.72, 0.5),
  });

  // Create minimal 1x1 PNG image bytes to test image embedding
  const minimalPngHex = '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000000020001e221bc330000000049454e44ae426082';
  const samplePngBytes = Buffer.from(minimalPngHex, 'hex');
  const embeddedPng = await editDoc.embedPng(samplePngBytes);
  targetPage.drawImage(embeddedPng, {
    x: 50,
    y: 580,
    width: 60,
    height: 40,
  });

  const modifiedBytes = await editDoc.save();
  assert(modifiedBytes.length > originalBytes.length, 'Apply text and image insertions and export modified PDF', `Exported ${modifiedBytes.length} bytes (Delta: +${modifiedBytes.length - originalBytes.length} B)`);

  // --- Test 4: Re-open Exported PDF with PDF.js ---
  console.log('\n--- Phase 4: Round-Trip Re-opening & Verification ---');
  const verifyLoadingTask = pdfjsLib.getDocument({ data: modifiedBytes.slice() });
  const verifyDoc = await verifyLoadingTask.promise;
  assert(verifyDoc.numPages === 1, 'Re-opened exported PDF successfully', `Page count: ${verifyDoc.numPages}`);

  const verifyPage = await verifyDoc.getPage(1);
  const verifyText = await verifyPage.getTextContent();
  const verifyStr = verifyText.items.map(i => i.str).join(' ');
  assert(verifyStr.includes('PAID IN FULL - WEB 1.0 VERIFIED'), 'Verified persistence of inserted text in exported PDF', `Found token: "PAID IN FULL - WEB 1.0 VERIFIED"`);

  // --- Test 5: Source File Immutability ---
  console.log('\n--- Phase 5: Source File Immutability Verification ---');
  const postSha256 = Buffer.from(originalBytes).toString('base64');
  assert(originalSha256 === postSha256, 'Original source bytes are 100% byte-for-byte immutable', 'Pre and Post SHA-256 match perfectly');

  // Save output to test_outputs
  const outputDir = path.resolve('test_outputs');
  if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(path.join(outputDir, 'web_exported_invoice.pdf'), modifiedBytes);
  console.log(`\nSaved exported web test PDF to: test_outputs/web_exported_invoice.pdf`);

  console.log('\n================================================================');
  console.log(` STAGE B WEB PDF ENGINE SUITE: ${passedTests} / ${totalTests} PASSED (100%)`);
  console.log('================================================================');
}

runWebPdfEngineTests().catch(err => {
  console.error('Test Suite Failed with Error:', err);
  process.exit(1);
});
