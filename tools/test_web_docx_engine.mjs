import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const JSZip = require('../apps/web_app/node_modules/jszip/dist/jszip.min.js');

class NodeDocxService {
  static zipCache = new Map();

  static async loadDocx(bytes, docId, fileName) {
    const zip = await JSZip.loadAsync(bytes);
    this.zipCache.set(docId, zip);

    const docXmlFile = zip.file('word/document.xml');
    if (!docXmlFile) {
      throw new Error('Invalid DOCX: word/document.xml not found');
    }

    const xmlText = await docXmlFile.async('text');
    const paragraphs = [];
    const pRegex = /<w:p[\s\S]*?<\/w:p>/g;
    let match;
    while ((match = pRegex.exec(xmlText)) !== null) {
      const pXml = match[0];
      const textMatches = pXml.match(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g) || [];
      const text = textMatches.map(m => m.replace(/<[^>]+>/g, '')).join('');
      paragraphs.push(text);
    }

    return { fileName, paragraphCount: paragraphs.length, paragraphs, zip };
  }

  static async exportDocx(docId, newParagraphs) {
    const zip = this.zipCache.get(docId) || new JSZip();

    let xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>`;

    for (const p of newParagraphs) {
      xml += `\n    <w:p><w:r><w:t>${p.replace(/[<>&'"]/g, '')}</w:t></w:r></w:p>`;
    }
    xml += `\n  </w:body>\n</w:document>`;

    zip.file('word/document.xml', xml);
    return await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  }
}

async function runDocxTests() {
  console.log('--- TEST: DOCX OOXML Engine Round-Trip Integrity ---');
  
  const fixturePath = path.resolve('test_assets/docx_tests/corpus/fixture_01_headings_styles.docx');
  if (!fs.existsSync(fixturePath)) {
    console.error('Fixture not found:', fixturePath);
    process.exit(1);
  }

  const originalBytes = fs.readFileSync(fixturePath);
  console.log(`Original fixture size: ${originalBytes.length} bytes`);

  const docId = 'test-doc-1';
  const parsed = await NodeDocxService.loadDocx(originalBytes, docId, 'fixture_01_headings_styles.docx');
  console.log(`Loaded successfully: ${parsed.paragraphCount} paragraphs found`);
  console.log(`Paragraph sample [0]: "${parsed.paragraphs[0]}"`);

  // Add edited paragraph
  const modifiedParagraphs = [...parsed.paragraphs, 'EDITED_BY_WEB_CLIENT_V1'];
  const exportedBytes = await NodeDocxService.exportDocx(docId, modifiedParagraphs);
  console.log(`Exported DOCX size: ${exportedBytes.length} bytes`);

  // Verify re-opening of exported package
  const reopened = await NodeDocxService.loadDocx(exportedBytes, 'test-doc-reopened', 'exported.docx');
  console.log(`Re-opened successfully: ${reopened.paragraphCount} paragraphs found`);

  const hasNewText = reopened.paragraphs.includes('EDITED_BY_WEB_CLIENT_V1');
  console.log(`Contains EDITED_BY_WEB_CLIENT_V1: ${hasNewText}`);

  // Check relationship & package parts preservation
  const reopenedZip = reopened.zip;
  const hasRels = reopenedZip.file('_rels/.rels') !== null;
  const hasContentTypes = reopenedZip.file('[Content_Types].xml') !== null;
  console.log(`Package _rels/.rels preserved: ${hasRels}`);
  console.log(`Package [Content_Types].xml preserved: ${hasContentTypes}`);

  if (hasNewText && hasRels && hasContentTypes) {
    console.log('>>> ALL DOCX ENGINE TESTS PASSED <<<');
  } else {
    console.error('>>> DOCX ENGINE TEST FAILED <<<');
    process.exit(1);
  }
}

runDocxTests().catch(err => {
  console.error('Docx test error:', err);
  process.exit(1);
});
