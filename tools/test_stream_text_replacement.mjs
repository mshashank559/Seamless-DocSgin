import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';

const require = createRequire(import.meta.url);
const { PDFDocument, PDFRawStream, PDFName, PDFArray, PDFRef, rgb, StandardFonts } = require('../apps/web_app/node_modules/pdf-lib/dist/pdf-lib.js');
const pdfjsLib = require('../apps/web_app/node_modules/pdfjs-dist/legacy/build/pdf.js');
const pako = require('../apps/web_app/node_modules/pako/dist/pako.cjs.js');

async function testStreamReplacement() {
  console.log('================================================================');
  console.log('     TESTING GENUINE PDF STREAM TEXT REPLACEMENT IN BROWSER     ');
  console.log('================================================================\n');

  const pdfPath = 'test_assets/sample_invoice.pdf';
  const originalBytes = fs.readFileSync(pdfPath);
  const preSha256 = Buffer.from(originalBytes).toString('base64');
  console.log(`[1] Loaded real fixture: ${pdfPath} (${originalBytes.length} bytes)`);

  // Verify original text with PDF.js
  const doc1 = await pdfjsLib.getDocument({ data: new Uint8Array(originalBytes) }).promise;
  const page1 = await doc1.getPage(1);
  const text1 = (await page1.getTextContent()).items.map(i => i.str).join(' ');
  console.log(`[2] Original extracted text: "${text1}"`);
  if (!text1.includes('ORIGINAL INVOICE')) {
    throw new Error('Fixture must contain ORIGINAL INVOICE');
  }

  // Load in pdf-lib
  const pdfDoc = await PDFDocument.load(new Uint8Array(originalBytes));
  const pages = pdfDoc.getPages();
  const pageNode = pages[0].node;

  // Retrieve contents
  const contentsRefOrStream = pageNode.Contents();
  const context = pdfDoc.context;

  function processStream(stream) {
    if (!stream) return;
    const filter = stream.dict.get(PDFName.of('Filter'));
    let decodedBytes;
    const rawBytes = stream.getContents();

    if (filter && filter.toString() === '/FlateDecode') {
      try {
        decodedBytes = pako.inflate(rawBytes);
      } catch (e) {
        decodedBytes = rawBytes;
      }
    } else {
      decodedBytes = rawBytes;
    }

    let streamStr = new TextDecoder('latin1').decode(decodedBytes);

    // pdf-lib encodes text as hex strings (<48656C6C6F> Tj); match there too
    const toHex = (str) => {
      let hex = '';
      for (let i = 0; i < str.length; i++) hex += str.charCodeAt(i).toString(16).padStart(2, '0').toUpperCase();
      return hex;
    };
    const hexTarget = toHex('ORIGINAL INVOICE');
    const hexReplacement = toHex('TAX INVOICE (PAID)');

    // Look for target string (literal or hex-encoded)
    if (streamStr.includes('ORIGINAL INVOICE') || streamStr.includes(hexTarget)) {
      console.log('    Found matching text operator in content stream!');
      // Replace text directly in the stream operator (literal strings)
      streamStr = streamStr.replaceAll('ORIGINAL INVOICE', 'TAX INVOICE (PAID)');
      streamStr = streamStr.replaceAll('#1001', '#9999');

      streamStr = streamStr.replaceAll(hexTarget, hexReplacement);
      streamStr = streamStr.replaceAll(toHex('#1001'), toHex('#9999'));

      const reEncoded = new TextEncoder().encode(streamStr);
      let newStreamBytes;
      if (filter && filter.toString() === '/FlateDecode') {
        newStreamBytes = pako.deflate(reEncoded);
      } else {
        newStreamBytes = reEncoded;
      }

      // Re-assign stream contents
      const newRawStream = context.flateStream(newStreamBytes);
      // Copy over dictionary entries
      stream.dict.set(PDFName.of('Length'), context.obj(newStreamBytes.length));
      stream.contents = newStreamBytes;
      console.log('    Stream contents successfully modified and re-encoded!');
    }
  }

  if (contentsRefOrStream instanceof PDFRef) {
    const stream = context.lookup(contentsRefOrStream);
    processStream(stream);
  } else if (contentsRefOrStream instanceof PDFArray) {
    for (let i = 0; i < contentsRefOrStream.size(); i++) {
      const sRef = contentsRefOrStream.get(i);
      const stream = context.lookup(sRef);
      processStream(stream);
    }
  } else {
    processStream(contentsRefOrStream);
  }

  const modifiedBytes = await pdfDoc.save();
  console.log(`[3] Saved modified PDF: ${modifiedBytes.length} bytes`);

  // Verify re-opening with PDF.js
  const doc2 = await pdfjsLib.getDocument({ data: modifiedBytes.slice() }).promise;
  const page2 = await doc2.getPage(1);
  const text2 = (await page2.getTextContent()).items.map(i => i.str).join(' ');
  console.log(`[4] Post-replacement extracted text: "${text2}"`);

  const originalRemoved = !text2.includes('ORIGINAL INVOICE');
  const replacementPresent = text2.includes('TAX INVOICE (PAID)');

  console.log('\n--- VERIFICATION RESULTS ---');
  console.log(` [${originalRemoved ? 'PASS' : 'FAIL'}] "ORIGINAL INVOICE" was purged from content stream: ${originalRemoved}`);
  console.log(` [${replacementPresent ? 'PASS' : 'FAIL'}] "TAX INVOICE (PAID)" is present in content stream: ${replacementPresent}`);

  // Verify source file immutability
  const postSha256 = Buffer.from(fs.readFileSync(pdfPath)).toString('base64');
  const sourceUntouched = (preSha256 === postSha256);
  console.log(` [${sourceUntouched ? 'PASS' : 'FAIL'}] Source file SHA-256 untouched: ${sourceUntouched}`);

  if (originalRemoved && replacementPresent && sourceUntouched) {
    console.log('\nSUCCESS: Genuine PDF stream text replacement verified 100% cleanly in JavaScript/TypeScript!');
  } else {
    throw new Error('Stream replacement verification failed');
  }
}

testStreamReplacement().catch(err => {
  console.error('Error during stream test:', err);
  process.exit(1);
});
