-- Region-first btree indexes on region-scoped crm_schema tables (matches
-- ddlSync planStandardIndexes):
--   (region_id, updated_at DESC)  — default scoped list sort
--   (region_id, status|is_deleted) — envelope columns when present
--   (region_id, <field>)          — promoted registry fields with is_indexed (non-FK)
-- Then drops the superseded single-column indexes:
--   <table>_<column>_idx  for those columns
--   <table>_region_id_idx (covered by the composites' leading column)
-- FK indexes and (updated_at DESC) stay for joins / all-regions reads.
-- Idempotent. Ops: CREATE INDEX locks writes per table — run in a
-- maintenance window on large tables (see docs/upgrading.md).

DO $$
DECLARE
  t record;
  f record;
  old_idx text;
BEGIN
  FOR t IN
    SELECT c.table_name, e.id AS entity_id, e.api_name
    FROM information_schema.columns c
    JOIN public.entities e
      ON COALESCE(NULLIF(e.backend_config->>'table', ''), e.api_name) = c.table_name
     AND e.deleted_at IS NULL
    WHERE c.table_schema = 'crm_schema'
      AND c.column_name = 'region_id'
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'crm_schema'
        AND table_name = t.table_name
        AND column_name = 'updated_at'
    ) THEN
      EXECUTE format(
        'CREATE INDEX IF NOT EXISTS %I ON crm_schema.%I (region_id, updated_at DESC)',
        t.table_name || '_rgn_updated_at_idx',
        t.table_name
      );
    END IF;

    FOR f IN
      SELECT col.column_name::text AS api_name
      FROM information_schema.columns col
      WHERE col.table_schema = 'crm_schema'
        AND col.table_name = t.table_name
        AND col.column_name IN ('status', 'is_deleted')
      UNION
      SELECT fl.api_name::text
      FROM public.fields fl
      JOIN information_schema.columns col
        ON col.table_schema = 'crm_schema'
       AND col.table_name = t.table_name
       AND col.column_name = fl.api_name
      WHERE fl.entity_id = t.entity_id
        AND COALESCE(fl.is_indexed, false)
        AND fl.api_name NOT IN (
          'region_id', 'id', 'status', 'is_deleted', 'is_active',
          'date_created', 'date_updated', 'created_at', 'updated_at'
        )
        AND upper(COALESCE(fl.field_type, '')) <> 'ALIAS'
        AND NOT EXISTS (
          SELECT 1 FROM public.relations r
          WHERE r.field_id = fl.id
            AND r.kind IN ('M2O', 'M2M', 'O2M')
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.relations r
          WHERE r.kind = 'M2A'
            AND r.meta->>'many_collection' = t.api_name
            AND fl.api_name IN (
              r.meta->>'many_field',
              COALESCE(r.meta->>'junction_field', 'item'),
              COALESCE(r.meta->>'collection_field', 'collection')
            )
        )
    LOOP
      EXECUTE format(
        'CREATE INDEX IF NOT EXISTS %I ON crm_schema.%I (region_id, %I)',
        t.table_name || '_rgn_' || f.api_name || '_idx',
        t.table_name,
        f.api_name
      );

      old_idx := t.table_name || '_' || f.api_name || '_idx';
      IF EXISTS (
        SELECT 1
        FROM pg_index ix
        JOIN pg_class i ON i.oid = ix.indexrelid
        JOIN pg_namespace n ON n.oid = i.relnamespace
        WHERE n.nspname = 'crm_schema'
          AND i.relname = old_idx
          AND NOT ix.indisunique
          AND ix.indnatts = 1
      ) THEN
        EXECUTE format('DROP INDEX crm_schema.%I', old_idx);
      END IF;
    END LOOP;

    old_idx := t.table_name || '_region_id_idx';
    IF EXISTS (
      SELECT 1
      FROM pg_index ix
      JOIN pg_class i ON i.oid = ix.indexrelid
      JOIN pg_namespace n ON n.oid = i.relnamespace
      WHERE n.nspname = 'crm_schema'
        AND i.relname = old_idx
        AND NOT ix.indisunique
        AND ix.indnatts = 1
    ) AND EXISTS (
      SELECT 1
      FROM pg_class i
      JOIN pg_namespace n ON n.oid = i.relnamespace
      WHERE n.nspname = 'crm_schema'
        AND i.relname = t.table_name || '_rgn_updated_at_idx'
    ) THEN
      EXECUTE format('DROP INDEX crm_schema.%I', old_idx);
    END IF;
  END LOOP;
END $$;
