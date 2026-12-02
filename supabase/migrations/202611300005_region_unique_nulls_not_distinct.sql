-- Repair unique indexes rebuilt by 202611300004 without expression preservation
-- or NULLS NOT DISTINCT. Idempotent: skips indexes already correct.
-- Ops: DROP + CREATE UNIQUE INDEX per uq_* — exclusive lock on large tables;
-- run in a maintenance window (see docs/upgrading.md).

DO $$
DECLARE
  r record;
  col_exprs text[];
  where_sql text;
  new_cols text;
  has_region boolean;
  def text;
BEGIN
  FOR r IN
    SELECT
      c.relname AS tablename,
      i.relname AS indexname,
      ix.indrelid,
      ix.indexrelid,
      ix.indpred,
      ix.indnatts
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
  LOOP
    def := pg_get_indexdef(r.indexrelid);

    SELECT array_agg(pg_get_indexdef(r.indexrelid, g.ord, true) ORDER BY g.ord)
    INTO col_exprs
    FROM generate_series(1, r.indnatts) AS g(ord);

    IF col_exprs IS NULL OR array_length(col_exprs, 1) IS NULL THEN
      CONTINUE;
    END IF;

    has_region := EXISTS (
      SELECT 1
      FROM unnest(col_exprs) AS e(expr)
      WHERE lower(trim(e.expr)) = 'region_id'
    );

    IF has_region AND def ILIKE '%NULLS NOT DISTINCT%' THEN
      CONTINUE;
    END IF;

    where_sql := CASE
      WHEN r.indpred IS NOT NULL THEN pg_get_expr(r.indpred, r.indrelid)
      ELSE NULL
    END;

    IF has_region THEN
      new_cols := array_to_string(col_exprs, ', ');
    ELSE
      new_cols := 'region_id, ' || array_to_string(col_exprs, ', ');
    END IF;

    EXECUTE format('DROP INDEX IF EXISTS crm_schema.%I', r.indexname);
    IF where_sql IS NOT NULL THEN
      EXECUTE format(
        'CREATE UNIQUE INDEX %I ON crm_schema.%I (%s) NULLS NOT DISTINCT WHERE %s',
        r.indexname,
        r.tablename,
        new_cols,
        where_sql
      );
    ELSE
      EXECUTE format(
        'CREATE UNIQUE INDEX %I ON crm_schema.%I (%s) NULLS NOT DISTINCT',
        r.indexname,
        r.tablename,
        new_cols
      );
    END IF;
  END LOOP;
END $$;
