-- Region identity: fail-closed, DB-sourced.
-- Explicit all-regions grant; index region_id; unique indexes include region_id.

ALTER TABLE public.app_users
  ADD COLUMN IF NOT EXISTS access_all_regions boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.app_users.access_all_regions IS
  'Explicit grant to skip region stamp/filter. Not implied by admin. Audited on change.';

-- Btree indexes on every crm_schema.region_id column.
DO $$
DECLARE
  r record;
  idx text;
BEGIN
  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    WHERE c.table_schema = 'crm_schema'
      AND c.column_name = 'region_id'
  LOOP
    idx := r.table_name || '_region_id_idx';
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON crm_schema.%I (region_id)',
      idx,
      r.table_name
    );
  END LOOP;
END $$;

-- Rebuild unique indexes to lead with region_id (existence-oracle fix).
DO $$
DECLARE
  r record;
  col_names text[];
  where_sql text;
  new_cols text;
BEGIN
  FOR r IN
    SELECT
      n.nspname AS schemaname,
      c.relname AS tablename,
      i.relname AS indexname,
      pg_get_indexdef(ix.indexrelid) AS indexdef,
      ix.indrelid,
      ix.indexrelid,
      ix.indpred
    FROM pg_index ix
    JOIN pg_class i ON i.oid = ix.indexrelid
    JOIN pg_class c ON c.oid = ix.indrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'crm_schema'
      AND ix.indisunique
      AND i.relname LIKE 'uq_%'
      AND EXISTS (
        SELECT 1
        FROM pg_attribute a
        WHERE a.attrelid = ix.indrelid
          AND a.attname = 'region_id'
          AND a.attnum > 0
          AND NOT a.attisdropped
      )
      AND NOT EXISTS (
        SELECT 1
        FROM unnest(ix.indkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute a
          ON a.attrelid = ix.indrelid
         AND a.attnum = k.attnum
        WHERE a.attname = 'region_id'
      )
  LOOP
    SELECT array_agg(a.attname::text ORDER BY k.ord)
    INTO col_names
    FROM unnest(
      (SELECT ix2.indkey FROM pg_index ix2 WHERE ix2.indexrelid = r.indexrelid)
    ) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute a
      ON a.attrelid = r.indrelid
     AND a.attnum = k.attnum;

    IF col_names IS NULL OR array_length(col_names, 1) IS NULL THEN
      CONTINUE;
    END IF;

    where_sql := CASE
      WHEN r.indpred IS NOT NULL THEN pg_get_expr(r.indpred, r.indrelid)
      ELSE NULL
    END;

    new_cols := 'region_id, ' || array_to_string(col_names, ', ');

    EXECUTE format('DROP INDEX IF EXISTS crm_schema.%I', r.indexname);
    IF where_sql IS NOT NULL THEN
      EXECUTE format(
        'CREATE UNIQUE INDEX %I ON crm_schema.%I (%s) WHERE %s',
        r.indexname,
        r.tablename,
        new_cols,
        where_sql
      );
    ELSE
      EXECUTE format(
        'CREATE UNIQUE INDEX %I ON crm_schema.%I (%s)',
        r.indexname,
        r.tablename,
        new_cols
      );
    END IF;
  END LOOP;
END $$;
