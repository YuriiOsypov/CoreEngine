export const typeDefs = /* GraphQL */ `
  scalar JSON

  enum BackendTarget {
    DIRECTUS
    STRAPI
    PAYLOAD
    SUPABASE
    PLATFORM
    HASURA
  }

  enum RelationKind {
    M2O
    O2M
    M2M
    M2A
  }

  type Language {
    code: String!
    label: String!
    isDefault: Boolean!
    isActive: Boolean!
    sort: Int!
  }

  type TranslationEntry {
    key: String!
    language: String!
    value: String!
    namespace: String!
  }

  type LocalizedLabel {
    language: String!
    label: String!
  }

  type Field {
    id: ID!
    apiName: String!
    label: String!
    type: String!
    interface: String!
    options: JSON
    displayOptions: JSON
    labelTranslations: [LocalizedLabel!]!
    required: Boolean!
    readonly: Boolean!
    hidden: Boolean!
    sort: Int!
    isSystem: Boolean!
    """Single-column uniqueness flag (crm_schema unique index)."""
    isUnique: Boolean!
    """Optional btree index on crm_schema column (Lookups always indexed)."""
    isIndexed: Boolean!
    """Field-level security tier: 0 none, 1 restricted, 2 confidential."""
    sensitivity: Int!
    """True when the caller's role may not read this field (value is never returned)."""
    restricted: Boolean!
    """True when the caller's role may not write this field (writes are rejected)."""
    writeRestricted: Boolean!
    """M2O / O2M / M2M / M2A when this field participates in a relation; null otherwise."""
    relationKind: RelationKind
    """Related entity api_name when this field is an M2O (or similar); null otherwise."""
    relatedEntityApiName: String
  }

  type Relation {
    id: ID!
    kind: RelationKind!
    fieldApiName: String!
    relatedEntityApiName: String
    junctionEntityApiName: String
    allowedEntityApiNames: [String!]!
    meta: JSON
  }

  type EntitySyncSummary {
    lastSyncedVersion: Int
    lastSyncedAt: String
    status: String!
    lastError: String
  }

  """Composite or named unique group (Directus-style avoid-duplicates)."""
  type EntityUniqueGroup {
    name: String!
    fields: [String!]!
  }

  input EntityUniqueGroupInput {
    name: String!
    fields: [String!]!
  }

  """Same-record condition for a record automation rule."""
  type EntityRecordAutomationCondition {
    field: String!
    operator: String!
    value: JSON
    """literal (default) | field"""
    valueSource: String!
    """Other field api_name when valueSource=field"""
    compareField: String
  }

  input EntityRecordAutomationConditionInput {
    field: String!
    operator: String!
    value: JSON
    valueSource: String
    compareField: String
  }

  """Admin rule: on create/update/delete, when conditions match, set fields and/or run actions."""
  type EntityRecordAutomationAction {
    """notify | break | trigger_flow"""
    type: String!
    """info | warn (notify only)"""
    severity: String
    """Toast message (notify only)"""
    message: String
    """app_flow_triggers key (trigger_flow only)"""
    flowKey: String
  }

  input EntityRecordAutomationActionInput {
    type: String!
    severity: String
    message: String
    flowKey: String
  }

  type EntityRecordAutomation {
    id: String!
    name: String!
    enabled: Boolean!
    """Lower number runs first."""
    sort: Int!
    """create, update, delete, and/or open"""
    triggers: [String!]!
    """and | or"""
    logic: String!
    conditions: [EntityRecordAutomationCondition!]!
    """Fields that must change in this write (create/update only; ignored for open/delete)."""
    requireChanged: [String!]!
    """Field → value. Special tokens: $NOW, $NULL, or {{DATE_ADD_DAYS(...)}} templates"""
    setFields: JSON!
    """Side effects: notify (toast), trigger_flow (after save), break (stop later rules)."""
    actions: [EntityRecordAutomationAction!]!
  }

  input EntityRecordAutomationInput {
    id: String
    name: String!
    enabled: Boolean
    sort: Int
    triggers: [String!]
    logic: String
    conditions: [EntityRecordAutomationConditionInput!]
    requireChanged: [String!]
    setFields: JSON
    actions: [EntityRecordAutomationActionInput!]
  }

  """Create/update registry field (Fields & Relationships)."""
  input RegistryFieldInput {
    apiName: String
    label: String
    type: String
    interface: String
    required: Boolean
    readonly: Boolean
    hidden: Boolean
    sort: Int
    options: JSON
    displayOptions: JSON
    isUnique: Boolean
    isIndexed: Boolean
    """0 none, 1 restricted, 2 confidential."""
    sensitivity: Int
    """M2O and M2M supported for create; O2M/M2A create not yet."""
    relationKind: RelationKind
    relatedEntity: String
    junctionEntity: String
    relationMeta: JSON
  }

  type Entity {
    id: ID!
    apiName: String!
    label: String!
    """Optional description (stored in backend_config.note)."""
    note: String
    icon: String
    singleton: Boolean!
    group: String
    displayTemplate: String
    """SUPABASE | PLATFORM | HASURA | DIRECTUS (STRAPI/PAYLOAD reserved)."""
    backendTarget: BackendTarget!
    """Storage + uniqueGroups + note/accountability JSON from public.entities.backend_config."""
    backendConfig: JSON!
    """Effective unique groups (backend_config.uniqueGroups + fields.is_unique)."""
    uniqueGroups: [EntityUniqueGroup!]!
    """Record automations (admin only; empty for non-admins). Rules live in backend_config.automations."""
    automations: [EntityRecordAutomation!]!
    labelTranslations: [LocalizedLabel!]!
    hidden: Boolean!
    """all | activity | null (do not track). Default all when unset."""
    accountability: String
    """Default sensitivity for new fields (0 none, 1 restricted, 2 confidential)."""
    defaultFieldSensitivity: Int!
    """owner = non-admins only access rows they created (user_created); null = off."""
    rowLevelSecurity: String
    """M2O field whose parent user_created is stamped on create; null = creator owns the row."""
    inheritOwnerFrom: String
    """
    Extra UUID/M2O fields that grant read when equal to me (OR owner).
    Update/delete stay owner-only. Example: [\"to_user\"] on Message.
    """
    rowLevelReadAlsoIf: [String!]!
    """
    When true, users with the same app role as the row owner may read
    (list/get). Update/delete stay owner-only. Feeds BFF resolveReadPeerOwnerIds.
    """
    rowLevelReadAlsoIfSameRole: Boolean!
    """
    When true, teammates of the row owner may read (list/get).
    Update/delete stay owner-only. Unions into resolveReadPeerOwnerIds.
    """
    rowLevelReadAlsoIfSameTeam: Boolean!
    """
    Legacy pack flag. Region stamp/filter uses verified app_users.location_id
    or access_all_locations (independent of Owner RLS; fail closed).
    """
    rowLevelFilterByUserRegion: Boolean!
    """
    When true, object is shared across regions: no system region_id
    (no stamp/filter). Document objects are always shared.
    """
    shareAcrossLocations: Boolean!
    """
    ArchiveEngine cold-archive config (backend_config.archive).
    JSON: enabled, when[], hotRetentionDays, dateField, partyField,
    parentFields[], includes[{ kind, source, entity, fields, includeTemplateSnapshot }].
    """
    archive: JSON!
    """Platform / internal object — hidden from Object Manager pickers."""
    internal: Boolean!
    fields: [Field!]!
    relations: [Relation!]!
    syncState: EntitySyncSummary
  }

  input UpdateEntityMetaInput {
    label: String
    note: String
    icon: String
    displayTemplate: String
    hidden: Boolean
    singleton: Boolean
    internal: Boolean
    """Pass null to disable tracking. Use \"all\" or \"activity\"."""
    accountability: String
    """Default sensitivity for newly created fields (0–2)."""
    defaultFieldSensitivity: Int
    """Pass \"owner\" to enable owner row security, or null to disable."""
    rowLevelSecurity: String
    """M2O field api_name for parent-owner inheritance on create; null to clear."""
    inheritOwnerFrom: String
    """
    Extra fields that grant read when equal to me (OR owner). Pass [] or null to clear.
    Ignored when rowLevelSecurity is off.
    """
    rowLevelReadAlsoIf: [String!]
    """
    Pass true to allow same-role peers to read; false/null to clear.
    Ignored when rowLevelSecurity is off.
    """
    rowLevelReadAlsoIfSameRole: Boolean
    """
    Pass true to allow team peers to read; false/null to clear.
    Ignored when rowLevelSecurity is off.
    """
    rowLevelReadAlsoIfSameTeam: Boolean
    """
    Legacy pack flag only — ignored at runtime. Region stamp/filter applies
    whenever the entity has the system region_id field (fail closed from
    verified app_users.location_id / access_all_locations).
    """
    rowLevelFilterByUserRegion: Boolean
    """
    Pass true to share records across all regions (retire system region_id).
    Pass false to restore region stamp/filter. Independent of Owner RLS.
    """
    shareAcrossLocations: Boolean
    """
    ArchiveEngine config object, or null to reset to disabled defaults.
    """
    archive: JSON
  }

  """Create a new registry object (Object Manager)."""
  input CreateRegistryEntityInput {
    apiName: String!
    label: String!
    note: String
    icon: String
    singleton: Boolean
    hidden: Boolean
    displayTemplate: String
    group: String
  }

  type LayoutSetting {
    id: ID!
    entityApiName: String!
    groupKey: String!
    subGroup: String
    roleId: ID
    payload: JSON!
    createdAt: String
    updatedAt: String
  }

  input UpsertLayoutSettingInput {
    settingId: String
    entityApiName: String!
    groupKey: String!
    subGroup: String
    roleId: ID
    name: String
    body: JSON!
  }

  """Directus-compatible dashboard row (public id = backend_dashboard_id)."""
  type Dashboard {
    id: ID!
    name: String!
    icon: String
    note: String
    color: String
    """Null = visible to all roles."""
    roleId: ID
    sourceSnapshot: JSON
    lastRefreshedAt: String
  }

  input UpsertDashboardInput {
    id: ID
    name: String!
    icon: String
    note: String
    color: String
    roleId: ID
    sourceSnapshot: JSON
    lastRefreshedAt: String
  }

  """Directus-compatible panel row (public id = backend_panel_id)."""
  type Panel {
    id: ID!
    dashboard: ID!
    name: String
    icon: String
    color: String
    show_header: Boolean
    note: String
    type: String!
    position_x: Int
    position_y: Int
    width: Int
    height: Int
    options: JSON
  }

  input UpsertPanelInput {
    id: ID
    dashboard: ID!
    name: String
    icon: String
    color: String
    show_header: Boolean
    note: String
    type: String!
    position_x: Int
    position_y: Int
    width: Int
    height: Int
    options: JSON
  }

  type RecordPage {
    nodes: [JSON!]!
    totalCount: Int!
  }

  type Health {
    ok: Boolean!
    service: String!
    registryEntities: Int!
    translationEntries: Int!
    layoutSettings: Int!
  }

  type RecordActivity {
    id: ID!
    entityApiName: String!
    recordId: ID!
    action: String!
    userId: ID
    comment: String
    createdAt: String!
    revisionIds: [ID!]!
  }

  type RecordActivityPage {
    nodes: [RecordActivity!]!
    totalCount: Int!
  }

  type RecordRevision {
    id: ID!
    activityId: ID
    entityApiName: String!
    recordId: ID!
    snapshot: JSON!
    parentRevisionId: ID
    createdAt: String!
  }

  type SchemaDriftItem {
    kind: String!
    entityApiName: String!
    fieldApiName: String
    registryValue: String
    backendValue: String
    message: String!
  }

  type EntityDriftReport {
    entityId: ID!
    entityApiName: String!
    backendTarget: String!
    status: String!
    drift: [SchemaDriftItem!]!
  }

  type EntitySyncState {
    entityId: ID!
    entityApiName: String!
    lastSyncedVersion: Int
    lastSyncedAt: String
    status: String!
    lastError: String
    backendSnapshot: JSON!
    updatedAt: String!
  }

  type SyncJob {
    id: ID!
    entityId: ID
    jobType: String!
    status: String!
    payload: JSON!
    result: JSON!
    error: String
    createdAt: String!
    startedAt: String
    finishedAt: String
  }

  type Query {
    health: Health!
    languages: [Language!]!
    translations(
      language: String!
      namespace: String
      prefix: String
      limit: Int = 5000
    ): [TranslationEntry!]!
    translate(key: String!, language: String!, fallback: String): String!
    entities(includeHidden: Boolean = false): [Entity!]!
    entity(apiName: String!): Entity
    entitySchema(apiName: String!, language: String): Entity!
    """Full registry snapshot for Vue metadata caches (collections/fields/relations)."""
    registrySnapshot(includeHidden: Boolean = true): [Entity!]!
    layoutSettings(
      entity: String
      groupKey: String
      subGroup: String
    ): [LayoutSetting!]!
    record(entity: String!, id: ID!, fields: [String!]): JSON
    records(
      entity: String!
      filter: JSON
      fields: [String!]
      sort: [String!]
      search: String
      limit: Int = 50
      offset: Int = 0
      includeDeleted: Boolean = false
    ): RecordPage!
    recordActivities(
      entity: String!
      recordId: ID!
      actions: [String!]
      limit: Int = 50
      offset: Int = 0
    ): RecordActivityPage!
    recordRevisions(
      entity: String!
      recordId: ID!
      limit: Int = 500
    ): [RecordRevision!]!
    """File metadata by id from public.files (Supabase Storage)."""
    file(id: ID!, fields: [String!]): JSON
    """File metadata by ids from public.files."""
    files(ids: [ID!]!, fields: [String!]): [JSON!]!
    """Files attached to any CRM record (shared Files object)."""
    recordFiles(collection: String!, recordId: ID!, fields: [String!]): [JSON!]!
    schemaDrift(entity: String): [EntityDriftReport!]!
    entitySyncStates: [EntitySyncState!]!
    syncJobs(limit: Int = 20): [SyncJob!]!
    userSetting(
      userId: ID!
      collection: String!
      groupKey: String!
      key: String!
    ): JSON
    """Org-wide setting (e.g. company_profile locale / address)."""
    orgSetting(key: String!): JSON
    recentRecordViews(
      userId: ID!
      collection: String!
      limit: Int = 100
      offset: Int = 0
    ): RecentRecordPage!
    """App roles for layout/role pickers from app_roles (id = backend_role_id)."""
    roles: [Role!]!
    """Admin list of all app_roles (id = app_roles.id)."""
    appRolesAdmin: [AppRoleAdmin!]!
    """Admin list of app_users (includes inactive)."""
    appUsersAdmin(search: String, includeInactive: Boolean = true): [AppUserAdmin!]!
    """Admin list of app_teams with membership."""
    appTeamsAdmin: [AppTeamAdmin!]!
    """Admin list of app_locations."""
    appLocationsAdmin: [AppLocationAdmin!]!
    """
    Regions the caller may pick for home-region / create stamp.
    Scoped users get listAvailableLocationIdsForMe; admin / all-regions get every active region.
    """
    availableLocations: [AppLocationAdmin!]!
    """Permission matrix rows for a role (app_roles.id or backend_role_id)."""
    rolePermissions(roleId: ID!): [RolePermission!]!
    """Entities available for the role permission matrix."""
    permissionEntities: [PermissionEntity!]!
    """CRUD flags for the authenticated user's role (admins get full access)."""
    myRolePermissions: [RolePermission!]!
    """Current user from app_users (BFF JWT verified locally)."""
    me: CurrentUser!
    """App users for activity labels and user pickers."""
    users(
      ids: [ID!]
      search: String
      fields: [String!]
      limit: Int
      sort: [String!]
    ): [JSON!]!
    """Bookmark presets for document remote lists (app_presets)."""
    presets(
      fields: [String!]
      filter: JSON
      sort: [String!]
      limit: Int = -1
    ): [JSON!]!
    """Dashboard metadata (app_dashboards)."""
    dashboards(
      fields: [String!]
      sort: [String!]
      limit: Int = -1
    ): [JSON!]!
    """Panel metadata (app_panels)."""
    panels(
      fields: [String!]
      filter: JSON
      sort: [String!]
      limit: Int = -1
    ): [JSON!]!
    """Aggregate query for dashboard panels over CRM entity tables (crm_schema)."""
    aggregateRecords(
      entity: String!
      aggregate: JSON!
      groupBy: [String!]
      filter: JSON
      limit: Int = -1
    ): [JSON!]!
    """Admin: cron jobs owned by the BFF scheduler."""
    scheduledTasks: [ScheduledTask!]!
    scheduledTaskRuns(taskId: ID!, limit: Int = 20): [ScheduledTaskRun!]!
    """Admin: recent scheduled runs with status FAILED."""
    failedScheduledTaskRuns(limit: Int = 50): [ScheduledTaskRun!]!
    """Admin: local flow triggers (app_flow_triggers) — key → http."""
    flowTriggers: [FlowTrigger!]!
    """Admin: recent failed runLocalFlow attempts (app_flow_dispatches)."""
    failedFlowDispatches(limit: Int = 50): [FlowDispatch!]!
    """
    Admin: recent flow runs (errors always; successes when config.debug was on).
    Optional flowKey filters to one external flow.
    """
    flowDispatches(flowKey: String, limit: Int = 50): [FlowDispatch!]!
    """
    Admin: append-only Setup / registry config change trail
    (entities, fields, roles, permissions, users, layouts, …).
    """
    configAudits(
      resourceType: String
      resourceKey: String
      limit: Int = 50
      offset: Int = 0
    ): ConfigAuditPage!
    """
    Group hierarchy with nested prices (exact group-field match per node).
    config is required: collections + parent/group/scope field paths from Tree settings.
    Always returns { tree, rows, sections }. When flatten is false, rows is [].
    """
    itemGroupPriceTree(
      priceGroupId: ID
      filter: JSON
      fields: [String!]
      flatten: Boolean = true
      config: JSON
    ): JSON
  }

  type ConfigAuditPage {
    nodes: [ConfigAudit!]!
    totalCount: Int!
  }

  type ConfigAudit {
    id: ID!
    action: String!
    resourceType: String!
    resourceKey: String!
    summary: String!
    userId: ID
    before: JSON
    after: JSON
    createdAt: String!
  }

  type ScheduledTask {
    id: ID!
    key: String!
    name: String!
    jobType: String!
    cron: String!
    schedule: JSON!
    timezone: String!
    enabled: Boolean!
    params: JSON!
    description: String
    lastRunAt: String
    nextRunAt: String
    lastStatus: String
    lastError: String
    createdAt: String!
    updatedAt: String!
  }

  type ScheduledTaskRun {
    id: ID!
    taskId: ID!
    taskKey: String
    taskName: String
    status: String!
    trigger: String!
    payload: JSON!
    result: JSON
    error: String
    startedAt: String!
    finishedAt: String
    createdAt: String!
  }

  type GenerateScheduleResult {
    templatesProcessed: Int!
    created: Int!
    skipped: Int!
  }

  """
  Server-side DocEngine generation for automations / n8n.
  Contract: docs/generate-document-api.md — implementation phased.
  """
  input GenerateDocumentInput {
    """Entity api_name (e.g. opportunity). Aligns with automation payload collection."""
    collectionName: String!
    """Record id to fill the template from."""
    recordId: ID!
    templateId: ID!
    """pdf | html (default pdf)"""
    outputFormat: String = "pdf"
    """completed | draft (default completed)"""
    documentStatus: String = "completed"
    """Create/update doc_value (default true)"""
    persist: Boolean = true
    """Render file and set output_file (default true; Phase 2)"""
    renderOutput: Boolean = true
    """Merge/override mapped values"""
    valuesOverride: JSON
    """always_create | update_latest_draft (default always_create)"""
    upsertMode: String = "always_create"
  }

  type GenerateDocumentResult {
    docValueId: ID
    templateId: ID!
    templateSnapshotId: ID
    collectionName: String!
    recordId: ID!
    documentStatus: String!
    outputFormat: String!
    outputFileId: ID
    downloadUrl: String
    values: JSON
  }

  input UpsertScheduledTaskInput {
    id: ID
    key: String
    name: String!
    jobType: String!
    cron: String
    schedule: JSON
    timezone: String
    enabled: Boolean
    params: JSON
    description: String
  }

  type FlowDispatch {
    id: ID!
    flowKey: String!
    source: String!
    status: String!
    collection: String
    recordId: String
    error: String
    """Upstream / BFF HTTP status code when recorded."""
    httpStatus: Int
    """Truncated outbound request JSON (no auth headers)."""
    requestBody: String
    startedAt: String!
    finishedAt: String
    createdAt: String!
  }

  """Local app_flow_triggers row — maps a key used by automations/actions to a handler."""
  type FlowTrigger {
    key: String!
    """http (Setup). ack is internal/smoke only."""
    handler: String!
    enabled: Boolean!
    """http: { target?, url?, flowId?, method, headers, auth?, sync?, debug?, allowedRoles? }."""
    config: JSON!
    description: String
    updatedAt: String!
    """Latest app_flow_dispatches.started_at for this key (null if never run)."""
    lastLaunchedAt: String
  }

  input UpsertFlowTriggerInput {
    key: String!
    handler: String!
    enabled: Boolean
    config: JSON
    description: String
  }

  type Role {
    id: ID!
    name: String!
  }

  type AppRoleAdmin {
    id: ID!
    name: String!
    isAdmin: Boolean!
    """Non-admin roles may author reports scoped to their own role."""
    canAuthorReports: Boolean!
    backendRoleId: String
    userCount: Int!
  }

  type AppUserAdmin {
    id: ID!
    backendUserId: String
    email: String
    firstName: String
    lastName: String
    roleId: ID
    roleName: String
    locationId: ID
    locationName: String
    """Explicit grant to skip region filter (not implied by admin)."""
    accessAllLocations: Boolean!
    isActive: Boolean!
    hasPassword: Boolean!
  }

  type AppTeamAdmin {
    id: ID!
    name: String!
    isActive: Boolean!
    memberCount: Int!
    memberUserIds: [ID!]!
  }

  type AppLocationAdmin {
    id: ID!
    name: String!
    isActive: Boolean!
    userCount: Int!
    """Address object (country / street / city / state / postalCode)."""
    address: JSON
    """public.files id of the region logo image."""
    logo: ID
    """Catalog region id (partition location → clinic region)."""
    region: ID
    phone: String
    email: String
    note: String
  }

  type TransferOwnedRecordsEntityResult {
    entityApiName: String!
    updatedCount: Int!
    skippedCount: Int!
  }

  type TransferOwnedRecordsResult {
    fromOwnerId: String!
    toOwnerId: String!
    totalUpdated: Int!
    totalSkipped: Int!
    entities: [TransferOwnedRecordsEntityResult!]!
  }

  type RolePermission {
    entityApiName: String!
    canCreate: Boolean!
    canRead: Boolean!
    canUpdate: Boolean!
    canDelete: Boolean!
    canImport: Boolean!
    canExport: Boolean!
    """Bypass owner RLS for reads on this entity (still needs canRead). Modify All implies View All."""
    canViewAll: Boolean!
    """Bypass owner RLS for update/delete/restore (still needs canUpdate/canDelete)."""
    canModifyAll: Boolean!
    """Highest field sensitivity tier readable on this entity (0 none, 1 restricted, 2 confidential)."""
    maxReadSensitivity: Int!
    """Highest field sensitivity tier editable on this entity; never above maxReadSensitivity."""
    maxEditSensitivity: Int!
  }

  type PermissionEntity {
    apiName: String!
    label: String!
    hidden: Boolean!
  }

  input RolePermissionInput {
    entityApiName: String!
    canCreate: Boolean!
    canRead: Boolean!
    canUpdate: Boolean!
    canDelete: Boolean!
    canImport: Boolean!
    canExport: Boolean!
    canViewAll: Boolean
    canModifyAll: Boolean
    maxReadSensitivity: Int
    maxEditSensitivity: Int
  }

  input CreateAppRoleInput {
    name: String!
    isAdmin: Boolean = false
    canAuthorReports: Boolean = false
  }

  input UpdateAppRoleInput {
    name: String
    isAdmin: Boolean
    canAuthorReports: Boolean
  }

  input CreateAppUserInput {
    email: String!
    firstName: String
    lastName: String
    roleId: ID
    locationId: ID
    accessAllLocations: Boolean
    password: String
    isActive: Boolean = true
  }

  input UpdateAppUserInput {
    email: String
    firstName: String
    lastName: String
    roleId: ID
    locationId: ID
    accessAllLocations: Boolean
    isActive: Boolean
  }

  input CreateAppTeamInput {
    name: String!
    isActive: Boolean = true
  }

  input UpdateAppTeamInput {
    name: String
    isActive: Boolean
  }

  input CreateAppLocationInput {
    name: String!
    isActive: Boolean = true
    address: JSON
    logo: ID
    region: ID
    phone: String
    email: String
    note: String
  }

  input UpdateAppLocationInput {
    name: String
    isActive: Boolean
    address: JSON
    logo: ID
    region: ID
    phone: String
    email: String
    note: String
  }

  type CurrentUser {
    id: ID
    firstName: String
    lastName: String
    email: String
    adminAccess: Boolean!
    roleId: ID
    roleName: String
    roleAdminAccess: Boolean!
    """True when the user is admin or their role has can_author_reports."""
    canAuthorReports: Boolean!
    """Home location from app_users (verified identity)."""
    locationId: ID
    """Explicit grant to skip location filter (not implied by admin)."""
    accessAllLocations: Boolean!
    """Effective location for stamp/filter (= locationId when scoped)."""
    currentLocationId: ID
    mustChangePassword: Boolean!
    """
    When View-as-role is active: effective Owner-RLS / $CURRENT_USER actor
    (sample user of that role). Null when not previewing.
    """
    rolePreviewActorId: ID
  }

  type RecentRecordView {
    id: ID!
    userId: ID!
    collection: String!
    recordId: String!
    viewedAt: String!
  }

  type RecentRecordPage {
    ids: [ID!]!
    views: [RecentRecordView!]!
    totalCount: Int!
  }

  """Result of bulkUpdateRelatedFromAction (sourcePath × multiplier → targetField)."""
  type BulkUpdateRelatedResult {
    createdCount: Int!
    updatedCount: Int!
    skippedCount: Int!
  }

  type Mutation {
    upsertLayoutSetting(input: UpsertLayoutSettingInput!): LayoutSetting!
    deleteLayoutSetting(settingId: String!): Boolean!
    upsertDashboard(input: UpsertDashboardInput!): Dashboard!
    deleteDashboard(id: ID!): Boolean!
    upsertPanel(input: UpsertPanelInput!): Panel!
    deletePanel(id: ID!): Boolean!
    createRecord(entity: String!, data: JSON!, fields: [String!]): JSON!
    updateRecord(entity: String!, id: ID!, data: JSON!, fields: [String!]): JSON!
    """Run On-open automations for a record (detail view). May update fields and return toasts."""
    runOpenRecordAutomations(entity: String!, id: ID!, fields: [String!]): JSON!
    softDeleteRecord(entity: String!, id: ID!): JSON!
    """Hard-delete a row (junction rows, etc.). Prefer softDeleteRecord for business records."""
    deleteRecord(entity: String!, id: ID!): Boolean!
    restoreRecord(entity: String!, id: ID!): JSON!
    runSchemaDriftCheck(entity: String): SyncJob!
    """Apply registry→crm_schema DDL (ADD COLUMN, backfill, indexes, FKs) + unique indexes. dryRun defaults to true."""
    runSchemaSync(entity: String!, dryRun: Boolean = true): SyncJob!
    """Replace entities.backend_config.uniqueGroups and apply UNIQUE indexes when typed."""
    upsertEntityUniqueGroups(
      entity: String!
      groups: [EntityUniqueGroupInput!]!
      applyIndexes: Boolean = true
    ): [EntityUniqueGroup!]!
    """Replace entities.backend_config.automations (record field-update rules)."""
    upsertEntityAutomations(
      entity: String!
      automations: [EntityRecordAutomationInput!]!
    ): [EntityRecordAutomation!]!
    """Update entity label/icon/template/hidden/singleton + note/accountability in backend_config."""
    updateEntityMeta(entity: String!, input: UpdateEntityMetaInput!): Entity!
    """Create a registry object (+ system fields). applyDdl creates crm_schema table."""
    createRegistryEntity(
      input: CreateRegistryEntityInput!
      applyDdl: Boolean = true
    ): Entity!
    """Soft-delete a registry object (does not DROP crm_schema table)."""
    deleteRegistryEntity(entity: String!): Boolean!
    createAppRole(input: CreateAppRoleInput!): AppRoleAdmin!
    updateAppRole(id: ID!, input: UpdateAppRoleInput!): AppRoleAdmin!
    deleteAppRole(id: ID!): Boolean!
    createAppUser(input: CreateAppUserInput!): AppUserAdmin!
    updateAppUser(id: ID!, input: UpdateAppUserInput!): AppUserAdmin!
    """
    Update the signed-in user's home location (profile). Pass null for All locations
    when the caller may hold access_all_locations (admin or existing grant).
    Concrete locationId must be in availableLocations for the caller (or admin /
    all-locations); picking a concrete location clears access_all_locations.
    """
    updateMyLocation(locationId: ID): CurrentUser!
    setAppUserPassword(id: ID!, password: String!): Boolean!
    createAppTeam(input: CreateAppTeamInput!): AppTeamAdmin!
    updateAppTeam(id: ID!, input: UpdateAppTeamInput!): AppTeamAdmin!
    deleteAppTeam(id: ID!): Boolean!
    replaceTeamMembers(teamId: ID!, userIds: [ID!]!): AppTeamAdmin!
    createAppLocation(input: CreateAppLocationInput!): AppLocationAdmin!
    updateAppLocation(id: ID!, input: UpdateAppLocationInput!): AppLocationAdmin!
    deleteAppLocation(id: ID!): Boolean!
    """
    Bulk leaver transfer: reassign all owner-secured rows from one user to another
    (admin). Cascade updates inheritOwnerFrom children when a parent owner changes.
    Source may be inactive; destination must be active.
    """
    transferOwnedRecords(
      fromOwnerId: ID!
      toOwnerId: ID!
      entityApiNames: [String!]
    ): TransferOwnedRecordsResult!
    """Replace the full CRUD permission matrix for a role."""
    replaceRolePermissions(
      roleId: ID!
      permissions: [RolePermissionInput!]!
    ): [RolePermission!]!
    """Toggle fields.is_unique and optionally refresh UNIQUE indexes."""
    setFieldIsUnique(
      entity: String!
      field: String!
      isUnique: Boolean!
      applyIndexes: Boolean = true
    ): Boolean!
    """Create a registry field (+ optional M2O). applyDdl promotes crm_schema column."""
    createRegistryField(
      entity: String!
      input: RegistryFieldInput!
      applyDdl: Boolean = true
    ): Field!
    """Update a registry field by id. applyDdl runs DDL sync for the entity."""
    updateRegistryField(
      id: ID!
      input: RegistryFieldInput!
      applyDdl: Boolean = true
    ): Field!
    """Delete a non-system registry field (does not DROP physical column)."""
    deleteRegistryField(
      entity: String!
      field: String!
      applyDdl: Boolean = false
    ): Boolean!
    upsertUserSetting(
      userId: ID!
      collection: String!
      groupKey: String!
      key: String!
      value: JSON
    ): Boolean!
    upsertOrgSetting(key: String!, value: JSON): Boolean!
    upsertRecentRecordView(
      userId: ID!
      collection: String!
      recordId: ID!
      viewedAt: String
    ): RecentRecordView!
    upsertScheduledTask(input: UpsertScheduledTaskInput!): ScheduledTask!
    deleteScheduledTask(id: ID!): Boolean!
    runScheduledTask(id: ID!): ScheduledTaskRun!
    upsertFlowTrigger(input: UpsertFlowTriggerInput!): FlowTrigger!
    deleteFlowTrigger(key: String!): Boolean!
    """
    Generate a DocEngine document for a parent record (populate → optional PDF/HTML).
    See docs/generate-document-api.md. Stub until Phase 1 implementation.
    """
    generateDocument(input: GenerateDocumentInput!): GenerateDocumentResult!
    generateScheduleSlots(
      rangeStart: String!
      rangeEnd: String!
      providerIds: [ID!]
      facilityIds: [ID!]
    ): GenerateScheduleResult!
    """
    For each related row under the parent record, set targetField from a custom formula.
    formula uses {{source}} (sourcePath value) and {{prompt}} (multiplier), e.g.
    "{{source}} * (1 - {{prompt}} / 100)". Legacy presets multiply / percentOff still work.
    When sourceCollection + sourceLinkField are set, upserts related rows from the source
    collection (optionally active only) before applying the formula.
    Used by Record Action behavior bulkUpdateRelated.
    """
    bulkUpdateRelatedFromAction(
      collection: String!
      recordId: ID!
      relatedCollection: String!
      targetField: String!
      sourcePath: String!
      multiplier: Float!
      formula: String = "{{source}} * {{prompt}}"
      sourceCollection: String
      sourceLinkField: String
      activeSourcesOnly: Boolean = true
    ): BulkUpdateRelatedResult!
    """
    Patch rows in a list collection matching filter or explicit ids using a custom formula.
    Used by List View Action behavior bulkUpdate (filtered / visible scope).
    """
    bulkUpdateFilteredFromAction(
      collection: String!
      targetField: String!
      sourcePath: String!
      multiplier: Float!
      formula: String = "{{source}} * {{prompt}}"
      filter: JSON
      recordIds: [ID!]
    ): BulkUpdateRelatedResult!
  }
`
