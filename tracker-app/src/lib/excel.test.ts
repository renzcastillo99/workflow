import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { parseTrackerFile } from './excel'

/** A workbook shaped like the "Outgoing" log: a banner, group headings, header on row 5, spacer rows, no Project / Status columns. */
async function outgoing(extra?: (ws: ExcelJS.Worksheet) => void) {
  const wb = new ExcelJS.Workbook()
  wb.addWorksheet('Cover page').getCell('B2').value = 'MLFF'
  const ws = wb.addWorksheet('Outgoing')
  ws.getCell('C1').value = 'MLFF OUTGOING DOCUMENT LOG'
  ws.getCell('C3').value = 'DOCUMENT IDENTIFICATION'
  const H = ['Document Ref. NO.', 'Document Title', 'Revision', '(Digital/ Printed copy)', 'Document Type', '(Sub-project area)', 'Transmittal No.']
  H.forEach((h, i) => { ws.getCell(5, 3 + i).value = h })
  ws.getCell(5, 10).value = 'Transmittal Date'
  ws.getCell(5, 11).value = 'Remarks'
  const rows: (string | Date | null)[][] = [
    ['MLFF-EGIS-IN-PRO-HSE-000031', '', '', 'Printed Copy', 'Procedure', 'EHSS', '', null, ''],
    ['MLFF-EGIS_IN-PLA-HSE-000002', 'Emergency Preparedness and Response Plan', 'V01-00', 'Printed Copy', 'Procedure', 'EHSS', 'MLFF-EGIS_IN-TRA-MAN-000494', new Date(Date.UTC(2026, 0, 15)), 'ok'],
    ['MLFF-EGIS-IN-PRO-HSE-000031', 'Safety Guidelines on Lone Working_Ver 01-00', 'V01-00', 'Printed Copy', 'Procedure', 'EHSS', 'MLFF-EGIS_IN-TRA-MAN-000501', 'N/A', ''],
  ]
  rows.forEach((r, i) => r.forEach((v, c) => { ws.getCell(8 + i, 3 + c).value = v as ExcelJS.CellValue }))
  extra?.(ws)
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer
}

describe('reading a real-world log (header row, not fixed positions)', () => {
  it('finds the "Outgoing" tab and the header row, and reads rows with blank titles', async () => {
    const r = await parseTrackerFile(await outgoing(), 'MLFF_Outgoing.xlsx')
    expect(r.errors).toEqual([])
    expect(r.sheetName).toBe('Outgoing')
    expect(r.headerRow).toBe(5)
    expect(r.payload.rows).toHaveLength(3)
    expect(r.payload.rows[0]).toMatchObject({ doc_ref: 'MLFF-EGIS-IN-PRO-HSE-000031', title: '', copy_type: 'Printed Copy', doc_type: 'Procedure', sub_area: 'EHSS', ord: 8 })
    expect(r.payload.rows[1]).toMatchObject({ title: 'Emergency Preparedness and Response Plan', revision: 'V01-00', transmittal_no: 'MLFF-EGIS_IN-TRA-MAN-000494', submission_date: '2026-01-15' })
  })
  it('asks for the project when the file has no Project column, and fills it in', async () => {
    const r = await parseTrackerFile(await outgoing(), 'MLFF_Outgoing.xlsx')
    expect(r.needsProject).toBe(true)
    expect(r.suggestedProject).toBe('MLFF Outgoing')
    const ok = await parseTrackerFile(await outgoing(), 'MLFF_Outgoing.xlsx', { project: 'MLFF' })
    expect(ok.needsProject).toBe(false)
    expect(ok.payload.rows.every((x) => x.project === 'MLFF')).toBe(true)
    expect(ok.payload.projects).toEqual([{ category: 'ACTIVE', code: '', name: 'MLFF', client: '' }])
  })
  it('an unreadable date is a note, not a failure; a missing Status column is noted; the extra columns are listed', async () => {
    const r = await parseTrackerFile(await outgoing(), 'x.xlsx', { project: 'MLFF' })
    expect(r.warnings.join('\n')).toMatch(/Row 10: the date "N\/A".*left empty/)
    expect(r.warnings.join('\n')).toMatch(/No Status column/)
    expect(r.payload.rows.every((x) => x.status === '')).toBe(true)
    expect(r.columns!.map((c) => c.field)).toEqual(expect.arrayContaining(['doc_ref', 'title', 'revision', 'copy_type', 'doc_type', 'sub_area', 'transmittal_no', 'submission_date', 'remarks']))
  })
  it('skips rows without a reference and says so; gives a useful error when no list is found', async () => {
    const r = await parseTrackerFile(await outgoing((ws) => { ws.getCell('D12').value = 'A title with no ref' }), 'x.xlsx', { project: 'P' })
    expect(r.payload.rows).toHaveLength(3)
    expect(r.warnings.join('\n')).toMatch(/Row 12: skipped, it has no Document Ref/)
    const wb = new ExcelJS.Workbook(); wb.addWorksheet('Sheet1').getCell('A1').value = 'hello'
    const bad = await parseTrackerFile((await wb.xlsx.writeBuffer()) as ArrayBuffer, 'x.xlsx')
    expect(bad.errors[0]).toMatch(/Could not find the document list.*"Sheet1"/)
  })
  it('works when columns are in a different order and a Status column exists', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Log')
    ;['Status', 'Project', 'Title', 'Document Ref. No.', 'Reply Due Date', 'Response Date', 'Comments Due Date'].forEach((h, i) => { ws.getCell(2, i + 1).value = h })
    ;['Approved', 'MMSP', 'Cable plan', 'DOC-9', new Date(Date.UTC(2026, 1, 1)), new Date(Date.UTC(2026, 1, 2)), new Date(Date.UTC(2026, 1, 3))].forEach((v, i) => { ws.getCell(3, i + 1).value = v as ExcelJS.CellValue })
    const r = await parseTrackerFile((await wb.xlsx.writeBuffer()) as ArrayBuffer, 'a.xlsx')
    expect(r.errors).toEqual([])
    expect(r.payload.rows[0]).toMatchObject({ status: 'Approved', project: 'MMSP', title: 'Cable plan', doc_ref: 'DOC-9', reply_due_date: '2026-02-01', response_date: '2026-02-02', comments_due_date: '2026-02-03' })
    expect(r.payload.projects.map((p) => p.name)).toEqual(['MMSP'])
  })
})
