export type Court = 'client' | 'egis' | 'closed'
export type Flag = 'OVERDUE' | 'Due soon' | 'On track' | 'Closed' | 'Actioned' | 'Update status' | 'No due date' | 'No status'

export interface Project {
  id: string
  code: string | null
  name: string
  client: string | null
  category: 'ACTIVE' | 'INACTIVE' | 'SPARES'
}
export interface ProjectLinks {
  project_id: string
  excel_url: string | null
  folder_url: string | null
  external_visible: boolean
}
export interface Status {
  name: string
  court: Court
  sort_order: number
}
export interface Doc {
  id: string
  project_id: string
  doc_ref: string
  title: string
  revision: string | null
  copy_type: string | null
  doc_type: string | null
  sub_area: string | null
  transmittal_no: string | null
  submission_date: string | null // ISO yyyy-mm-dd
  issued_for: string | null
  comments_due_date: string | null
  response_date: string | null
  status: string
  reply_due_date: string | null
  reply_date: string | null
  update_target_date: string | null
  owner: string | null
  members: string | null
  remarks: string | null
  sort_order: number
  updated_at: string
}
export interface HistoryRow {
  id: number
  changed_at: string
  changed_by_name: string | null
  old_status: string | null
  new_status: string
}
export interface ImportLog {
  id: number
  imported_at: string
  imported_by_name: string | null
  file_name: string | null
  total_rows: number
  added: number
  updated: number
  removed: number
  status_changes: number
}
export interface Profile {
  id: string
  email: string
  full_name: string | null
  company: string | null
  role: 'admin' | 'user'
  active: boolean
  is_external: boolean
  /** invited, but has not chosen a password yet */
  pending?: boolean
}
