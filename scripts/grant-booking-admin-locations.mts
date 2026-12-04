import pg from 'pg'

const host = process.env.POSTGRES_HOST || 'localhost'
const port = Number(process.env.POSTGRES_PORT || 5434)
const database = process.env.POSTGRES_DB || 'kernel'
const user = process.env.POSTGRES_BOOTSTRAP_USER || 'postgres'
const password =
  process.env.POSTGRES_BOOTSTRAP_PASSWORD ||
  process.env.POSTGRES_PASSWORD ||
  '1'

const c = new pg.Client({ host, port, database, user, password })
await c.connect()
await c.query(
  `UPDATE public.app_users
   SET access_all_locations = true
   WHERE backend_user_id = $1`,
  ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'],
)
console.log('admin access_all_locations=true')
await c.end()
