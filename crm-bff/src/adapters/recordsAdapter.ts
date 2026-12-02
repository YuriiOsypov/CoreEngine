export {
  aggregateRecords,
  clearRecordsBackendCache,
  createRecord,
  findManyRecords,
  findOneRecord,
  findOneRecordAuditSnapshot,
  hardDeleteRecord,
  OPEN_AUTOMATIONS_APPLIED_KEY,
  restoreRecord,
  resolveRecordsBackend,
  resolveRecordsStore,
  runOpenRecordAutomations,
  softDeleteRecord,
  isSystemRecordAccess,
  SYSTEM_RECORD_ACCESS,
  updateRecord,
} from './records/facade.js'
export type { RecordsBackend } from './records/registry.js'
export type {
  RecordAccess,
  RecordsListParams,
  RecordsListResult,
  RecordsStore,
} from './records/types.js'
export { clearRecordRelationsCache } from './records/relations.js'
