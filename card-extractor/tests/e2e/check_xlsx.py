"""Verifies the browser-generated workbook: layout of the earlier export, plus a strict-reader check.

    python check_xlsx.py export.xlsx [reference.xlsx]
"""
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile

import openpyxl

OLD_HEADERS = ["Source File", "Name", "Title", "Company", "Address", "Email", "Mobile", "Phone", "Fax", "Website", "Notes"]
path = sys.argv[1]

assert zipfile.ZipFile(path).testzip() is None, "zip CRCs must be valid"
ws = openpyxl.load_workbook(path).active
headers = [c.value for c in ws[1]]
assert headers == OLD_HEADERS + ["QR Code / Link"], headers
assert ws.title == "Sheet1" and ws.freeze_panes == "A2" and ws.auto_filter.ref == f"A1:L{ws.max_row}"
assert ws.max_row == 15, ws.max_row                                             # header + 14 cards
cells = [c for r in ws.iter_rows(min_row=2) for c in r]
assert {type(c.value).__name__ for c in cells} <= {"str", "NoneType"}, "text or blank only (no numbers/formulas)"
assert all(c.value != "" for c in cells), "empty values are blank cells, like the earlier export"
row2 = {h: ws.cell(2, i + 1).value for i, h in enumerate(headers)}
assert row2["Source File"] == "scan.pdf::page1 [row1-col1]"
plus = [r for r in ws.iter_rows(min_row=2) if (r[6].value or "").startswith("+")]
assert plus and all(r[6].value[0] == "+" for r in plus), "leading '+' kept in Mobile"  # not turned into a formula/number
assert all(r[7].value is None for r in plus), "Phone is a truly blank cell when absent"
assert any(c.value == "EDITED NAME" for c in ws["B"]), "edited cell exported"
assert any("王小明" == c.value for c in ws["B"]) and any("星辰科技有限公司" == c.value for c in ws["D"])
assert any(c.value and "no '@'" in c.value for c in ws["K"]), "validation note in Notes"
assert ws["A1"].font.b, "header row is bold"
print(f"openpyxl: OK ({ws.max_row - 1} rows x {len(headers)} columns)")

if len(sys.argv) > 2:  # compare against the user's earlier export
    ref = openpyxl.load_workbook(sys.argv[2]).active
    assert [c.value for c in ref[1]] == OLD_HEADERS
    print("columns A-K identical to the earlier export: OK")

soffice = shutil.which("soffice")
if soffice:   # LibreOffice is a stricter, independent reader: convert to CSV and read it back
    out = tempfile.mkdtemp()
    subprocess.run([soffice, "--headless", "--convert-to", "csv:Text - txt - csv (StarCalc):44,34,76,1", "--outdir", out, path],
                   check=True, capture_output=True, timeout=120)
    csv_text = open(os.path.join(out, os.path.basename(path).replace(".xlsx", ".csv")), encoding="utf-8").read()
    import csv, io
    lo_rows = list(csv.reader(io.StringIO(csv_text)))
    assert lo_rows[0] == OLD_HEADERS + ["QR Code / Link"] and len(lo_rows) == 15, lo_rows[0]
    assert any(r[6].startswith("+") for r in lo_rows[1:]) and any(r[1] == "王小明" for r in lo_rows[1:])
    print("LibreOffice opened and read the workbook: OK")
