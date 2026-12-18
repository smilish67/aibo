import { connect } from './connect.ts'
const db = await connect()
console.log('Migrations applied to', db.dialect)
await db.close()
