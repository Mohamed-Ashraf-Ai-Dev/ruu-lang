// Baseline: sqlite CRUD in Node.js (node:sqlite, in-memory).
import { DatabaseSync } from 'node:sqlite';
const quick = process.argv.includes('quick');
const n = quick ? 5000 : 50000;
const db = new DatabaseSync(':memory:');
db.exec('create table items (id integer primary key, name text, price real)');
db.exec('begin immediate');
const st = db.prepare('insert into items (id, name, price) values (?, ?, ?)');
for (let i = 0; i < n; i++) {
  st.run(i, 'item' + (i % 997), (i % 100) + 0.5);
}
db.exec('commit');
const row = db.prepare('select count(*) as c, cast(coalesce(sum(price), 0) as integer) as s from items').get();
console.log('RESULT ' + Number(row.c) + ':' + Number(row.s));
db.close();
