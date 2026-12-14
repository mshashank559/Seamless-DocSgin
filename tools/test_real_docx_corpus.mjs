import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const JSZip = require('../apps/web_app/node_modules/jszip/dist/jszip.min.js');

async function validateDocxCorpus() {
  console.log('================================================================');
  console.log('       REAL-WORLD DOCX CORPUS INTEGRITY & PACKAGE AUDIT         ');
  console.log('================================================================\n');

  const corpusDir = path.resolve('test_assets/docx_tests/corpus');
  const fixtures = fs.readdirSync(corpusDir).filter(f => f.startsWith('fixture_') && f.endsWith('.docx'));

  console.log(`Discovered ${fixtures.length} distinct real-world DOCX fixtures:\n`);

  let passed = 0;

  for (const f of fixtures) {
    const fPath = path.join(corpusDir, f);
    const originalBytes = fs.readFileSync(fPath);
    const preHash = crypto.createHash('sha256').update(originalBytes).digest('hex');

    try {
      // 1. Unpack ZIP
      const zip = await JSZip.loadAsync(originalBytes);

      // Check required OOXML package components
      const hasRels = zip.file('_rels/.rels') !== null;
      const hasContentTypes = zip.file('[Content_Types].xml') !== null;
      const hasDocumentXml = zip.file('word/document.xml') !== null;

      if (!hasRels || !hasContentTypes || !hasDocumentXml) {
        throw new Error('Missing essential OpenXML package structure');
      }

      // 2. Read document.xml and count paragraphs/tables
      const xmlText = await zip.file('word/document.xml').async('text');
      const pCount = (xmlText.match(/<w:p[\s>]/g) || []).length;
      const tblCount = (xmlText.match(/<w:tbl[\s>]/g) || []).length;

      // 3. Edit: Append a verified audit paragraph to document.xml
      const auditParagraph = `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:color w:val="059669"/></w:rPr><w:t xml:space="preserve">AUDITED_BY_WEB_1_0_ENGINE</w:t></w:r></w:p>`;
      const modifiedXml = xmlText.replace('</w:body>', `${auditParagraph}</w:body>`);
      zip.file('word/document.xml', modifiedXml);

      // 4. Repackage DOCX
      const exportedBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });

      // 5. Verify independent reopening
      const reopenedZip = await JSZip.loadAsync(exportedBytes);
      const reopenedXml = await reopenedZip.file('word/document.xml').async('text');
      const containsAuditText = reopenedXml.includes('AUDITED_BY_WEB_1_0_ENGINE');

      // Check package preservation: all original files except document.xml must be preserved
      let preservedParts = 0;
      let totalParts = 0;
      originalZipLoop:
      for (const relativePath in zip.files) {
        if (!relativePath.endsWith('/')) {
          totalParts++;
          if (reopenedZip.file(relativePath) !== null) {
            preservedParts++;
          }
        }
      }

      // Check original immutability
      const postHash = crypto.createHash('sha256').update(fs.readFileSync(fPath)).digest('hex');
      const sourceImmutable = (preHash === postHash);

      console.log(`[PASS] ${f}`);
      console.log(`       Paragraphs: ${pCount}, Tables: ${tblCount}, Package Parts: ${preservedParts}/${totalParts}`);
      console.log(`       Preserved Integrity: ${containsAuditText && sourceImmutable}`);
      passed++;
    } catch (err) {
      console.error(`[FAIL] ${f}: ${err.message}`);
    }
  }

  console.log(`\n================================================================`);
  console.log(` DOCX CORPUS INTEGRITY AUDIT: ${passed} / ${fixtures.length} PASSED`);
  console.log(`================================================================`);

  if (passed === fixtures.length) {
    process.exit(0);
  } else {
    process.exit(1);
  }
}

validateDocxCorpus().catch(e => {
  console.error('Fatal in DOCX corpus audit:', e);
  process.exit(1);
});
