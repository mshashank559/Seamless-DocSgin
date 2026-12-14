import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const pdfjsLib = require('../apps/web_app/node_modules/pdfjs-dist/legacy/build/pdf.js');
const { PDFDocument, PDFName, PDFRef, PDFArray } = require('../apps/web_app/node_modules/pdf-lib/dist/pdf-lib.js');
const pako = require('../apps/web_app/node_modules/pako/dist/pako.cjs.js');

function decodeAscii85(input) {
  let str = typeof input === 'string' ? input : new TextDecoder('latin1').decode(input);
  str = str.replace(/^<~/, '').replace(/~>$/, '').replace(/\s+/g, '');
  const bytes = [];
  let i = 0;
  while (i < str.length) {
    if (str[i] === 'z') { bytes.push(0,0,0,0); i++; continue; }
    const chunk = [];
    while (chunk.length < 5 && i < str.length) {
      const c = str.charCodeAt(i++);
      if (c >= 33 && c <= 117) chunk.push(c - 33);
    }
    if (chunk.length === 0) break;
    const pad = 5 - chunk.length;
    while (chunk.length < 5) chunk.push(84);
    let val = chunk[0]*52200625 + chunk[1]*614125 + chunk[2]*7225 + chunk[3]*85 + chunk[4];
    const out = [(val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff];
    for (let j = 0; j < 4 - pad; j++) bytes.push(out[j]);
  }
  return new Uint8Array(bytes);
}

function replaceTextInStream(streamText, targetText, replacementText) {
  let replacedCount = 0;
  const toHex = (str) => {
    let hex = '';
    for (let i = 0; i < str.length; i++) {
      hex += str.charCodeAt(i).toString(16).padStart(2, '0').toUpperCase();
    }
    return hex;
  };
  const targetHex = toHex(targetText);
  const replacementHex = toHex(replacementText);

  // 1. Literal strings Tj
  const literalTjRegex = /\(([^)]*)\)\s*(Tj|'|")/g;
  let modified = streamText.replace(literalTjRegex, (match, textInside, op) => {
    const unescaped = textInside.replace(/\\([()\\])/g, '$1');
    if (unescaped.includes(targetText)) {
      replacedCount++;
      const newText = unescaped.replace(targetText, replacementText);
      return `(${newText.replace(/([()\\])/g, '\\$1')}) ${op}`;
    }
    return match;
  });

  // 2. Hex strings Tj
  const hexTjRegex = /<([0-9a-fA-F\s]+)>\s*(Tj|'|")/g;
  modified = modified.replace(hexTjRegex, (match, hexInside, op) => {
    const cleanHex = hexInside.replace(/\s+/g, '').toUpperCase();
    if (cleanHex.includes(targetHex)) {
      replacedCount++;
      const newHex = cleanHex.replace(targetHex, replacementHex);
      return `<${newHex}> ${op}`;
    }
    return match;
  });

  // 3. TJ Arrays
  const tjArrayRegex = /\[([^\]]+)\]\s*TJ/g;
  modified = modified.replace(tjArrayRegex, (match, arrayContent) => {
    let arrayModified = false;
    const chunkRegex = /(\([^)]*\)|<[0-9a-fA-F\s]+>)/g;
    const modifiedArray = arrayContent.replace(chunkRegex, (chunk) => {
      if (chunk.startsWith('(')) {
        const inner = chunk.slice(1, -1).replace(/\\([()\\])/g, '$1');
        if (inner.includes(targetText)) {
          replacedCount++;
          arrayModified = true;
          return `(${inner.replace(targetText, replacementText).replace(/([()\\])/g, '\\$1')})`;
        }
      } else if (chunk.startsWith('<')) {
        const innerHex = chunk.slice(1, -1).replace(/\s+/g, '').toUpperCase();
        if (innerHex.includes(targetHex)) {
          replacedCount++;
          arrayModified = true;
          return `<${innerHex.replace(targetHex, replacementHex)}>`;
        }
      }
      return chunk;
    });
    return arrayModified ? `[${modifiedArray}] TJ` : match;
  });

  // 4. Direct stream text fallback
  if (replacedCount === 0 && modified.includes(targetText)) {
    modified = modified.replaceAll(targetText, replacementText);
    replacedCount++;
  }

  return { modifiedStream: modified, replacedCount };
}

async function extractTextWithPdfJs(bytes) {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    verbosity: 0
  });
  const doc = await loadingTask.promise;
  let fullText = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const textContent = await page.getTextContent();
    const pageText = textContent.items.map(item => item.str).join(' ');
    fullText += pageText + '\n';
  }
  return fullText.trim();
}

async function runRealPdfSuite() {
  console.log('================================================================');
  console.log('       REAL-WORLD PDF ENGINE RIGOROUS VALIDATION SUITE          ');
  console.log('================================================================\n');

  const fixtures = [
    {
      name: 'Single Page Flate-Compressed Invoice',
      path: 'test_assets/sample_invoice.pdf',
      target: 'ORIGINAL INVOICE',
      replacement: 'TAX INVOICE (VERIFIED)',
      page: 1,
      expectedToSucceed: true,
    },
    {
      name: 'Multi-Page Document (10-Page Benchmark with ASCII85 & Flate)',
      path: 'test_assets/large_pdfs/test_10pages.pdf',
      target: 'Section 1.1: Automated Performance Evaluation Batch',
      replacement: 'Section 1.1: AUDITED DOC ENGINE TELEMETRY',
      page: 1,
      expectedToSucceed: true,
    },
    {
      name: 'Vector Complex Graphic Paths (with ASCII85 & Flate)',
      path: 'test_assets/edge_cases/vector_complex_paths.pdf',
      target: 'Vector Graphics & Complex Paths Benchmark',
      replacement: 'VERIFIED VECTOR GRAPHIC SUITE',
      page: 1,
      expectedToSucceed: true,
    },
    {
      name: 'Password Protected Encrypted PDF (Should detect & reject)',
      path: 'test_assets/edge_cases/password_protected.pdf',
      target: 'Secret',
      replacement: 'Hacked',
      page: 1,
      expectedToSucceed: false,
    },
    {
      name: 'Corrupted File (Should handle gracefully)',
      path: 'test_assets/edge_cases/corrupted_file.pdf',
      target: 'None',
      replacement: 'None',
      page: 1,
      expectedToSucceed: false,
    }
  ];

  let passedTests = 0;
  let totalTests = fixtures.length;

  for (const f of fixtures) {
    console.log(`--- Testing: ${f.name} ---`);
    const rawFileBytes = fs.readFileSync(f.path);
    const preHash = crypto.createHash('sha256').update(rawFileBytes).digest('hex');
    console.log(`Original SHA-256: ${preHash}`);

    try {
      const pdfDoc = await PDFDocument.load(rawFileBytes.slice());
      const pages = pdfDoc.getPages();
      const pageIndex = f.page - 1;
      const pageNode = pages[pageIndex].node;
      const contents = pageNode.Contents();
      const context = pdfDoc.context;

      let anyReplaced = false;

      const processStream = (stream) => {
        if (!stream) return;
        const filter = stream.dict.get(PDFName.of('Filter'));
        let decodedBytes = stream.getContents();

        let isAscii85 = false;
        let isFlate = false;
        if (filter) {
          const filterStr = filter.toString();
          if (filterStr.includes('ASCII85Decode')) isAscii85 = true;
          if (filterStr.includes('FlateDecode')) isFlate = true;
        }

        if (isAscii85) {
          try { decodedBytes = decodeAscii85(decodedBytes); } catch (e) {}
        }
        if (isFlate) {
          try { decodedBytes = pako.inflate(decodedBytes); } catch (e) {}
        }

        const streamStr = new TextDecoder('latin1').decode(decodedBytes);
        const res = replaceTextInStream(streamStr, f.target, f.replacement);
        if (res.replacedCount > 0) {
          anyReplaced = true;
          let newBytes = new TextEncoder().encode(res.modifiedStream);
          newBytes = pako.deflate(newBytes);
          stream.dict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
          stream.dict.set(PDFName.of('Length'), context.obj(newBytes.length));
          stream.contents = newBytes;
        }
      };

      if (contents instanceof PDFRef) {
        processStream(context.lookup(contents));
      } else if (contents instanceof PDFArray) {
        for (let i = 0; i < contents.size(); i++) {
          processStream(context.lookup(contents.get(i)));
        }
      } else {
        processStream(contents);
      }

      const modifiedPdfBytes = await pdfDoc.save();

      // Check original immutability
      const postRaw = fs.readFileSync(f.path);
      const postHash = crypto.createHash('sha256').update(postRaw).digest('hex');
      const immutabilityClean = (preHash === postHash);

      // Reopen with PDF.js and extract text
      const extractedText = await extractTextWithPdfJs(modifiedPdfBytes);
      const targetAbsent = !extractedText.includes(f.target);
      const replacementPresent = extractedText.includes(f.replacement);

      console.log(`  -> Source immutable: ${immutabilityClean}`);
      console.log(`  -> Target absent: ${targetAbsent}`);
      console.log(`  -> Replacement present: ${replacementPresent}`);

      if (f.expectedToSucceed) {
        if (immutabilityClean && targetAbsent && replacementPresent) {
          console.log(` [PASS] Successfully sanitized and replaced in ${f.name}\n`);
          passedTests++;
        } else {
          console.log(` [FAIL] Replacement check failed for ${f.name}\n`);
        }
      } else {
        console.log(` [UNEXPECTED] Expected failure but passed for ${f.name}\n`);
      }
    } catch (err) {
      if (!f.expectedToSucceed) {
        console.log(` [PASS] Correctly detected and rejected unsupported/corrupt document: ${err.message}\n`);
        passedTests++;
      } else {
        console.log(` [FAIL] Unexpected error on supported document: ${err.message}\n`);
      }
    }
  }

  console.log(`================================================================`);
  console.log(` REAL-WORLD PDF RIGOROUS SUITE: ${passedTests} / ${totalTests} PASSED`);
  console.log(`================================================================`);

  if (passedTests === totalTests) {
    process.exit(0);
  } else {
    process.exit(1);
  }
}

runRealPdfSuite().catch(err => {
  console.error('Fatal error in PDF suite:', err);
  process.exit(1);
});
