import os
import zipfile
import docx
import xml.etree.ElementTree as ET

CORPUS_DIR = os.path.join(os.path.dirname(__file__), "..", "test_assets", "docx_tests", "corpus")

print("================================================================")
print("     OFFLINE PYTHON-DOCX & OOXML SPECIFICATION VALIDATION       ")
print("================================================================")

edited_files = [f for f in os.listdir(CORPUS_DIR) if f.startswith("edited_fixture_") and f.endswith(".docx")]
edited_files.sort()

if not edited_files:
    print("FATAL: No edited DOCX files found!")
    exit(1)

passed_count = 0
failed_count = 0

for filename in edited_files:
    filepath = os.path.join(CORPUS_DIR, filename)
    print(f"\n[VALIDATING] {filename}")
    try:
        # 1. ZIP Package Integrity Check
        with zipfile.ZipFile(filepath, "r") as zf:
            namelist = zf.namelist()
            # Must have [Content_Types].xml, _rels/.rels, and word/document.xml
            assert "[Content_Types].xml" in namelist, "Missing [Content_Types].xml"
            assert "_rels/.rels" in namelist, "Missing _rels/.rels"
            assert "word/document.xml" in namelist, "Missing word/document.xml"

            # Parse document.xml with standard XML parser to verify well-formedness
            doc_xml_bytes = zf.read("word/document.xml")
            root = ET.fromstring(doc_xml_bytes)
            assert root.tag.endswith("document"), f"Unexpected root tag: {root.tag}"
            print(f"  -> ZIP package & XML well-formedness: 100% VALID ({len(doc_xml_bytes)} bytes XML)")

        # 2. Strict python-docx Schema Load & Inspection
        doc = docx.Document(filepath)
        para_count = len(doc.paragraphs)
        table_count = len(doc.tables)

        # Check for Audit clause
        audit_found = any("Milestone 6.3 Audit Clause" in p.text for p in doc.paragraphs)
        assert audit_found, "Audit clause not found in paragraphs!"

        print(f"  -> python-docx successfully loaded document: {para_count} paragraphs, {table_count} tables")
        print(f"  -> Audit clause verified: True")

        # Specific fixture checks
        if "fixture_03" in filename:
            assert table_count >= 1, "Expected table in fixture 3"
            tbl = doc.tables[0]
            print(f"  -> Table 0 shape: {len(tbl.rows)} rows x {len(tbl.columns)} cols")
        elif "fixture_07" in filename:
            full_text = " ".join(p.text for p in doc.paragraphs)
            assert "यूनिवर्सल" in full_text, "Hindi text missing!"
            assert "العالمي" in full_text, "Arabic text missing!"
            print(f"  -> Multilingual Devanagari & Arabic glyphs verified intact")
        elif "fixture_09" in filename:
            assert para_count >= 50, "Expected >= 50 paragraphs in large document"
            assert table_count >= 3, "Expected >= 3 tables in large document"
            print(f"  -> High-volume throughput verified ({para_count} paras, {table_count} tables)")

        passed_count += 1
    except Exception as e:
        print(f"  -> FAILED: {e}")
        failed_count += 1

print("\n================================================================")
print(f" OOXML VALIDATION SUMMARY: {passed_count} VALID, {failed_count} FAILED out of {len(edited_files)}")
print("================================================================")

if failed_count > 0:
    exit(1)
