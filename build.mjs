import { cp, mkdir } from 'node:fs/promises';

const files = ['index.html', 'styles.css', 'app.js', 'ledger.js', 'assets'];
const output = new URL('./dist/', import.meta.url);
await mkdir(output, { recursive: true });
for (const file of files) {
  await cp(new URL(file, import.meta.url), new URL(file, output), { recursive: true });
}
console.log('Statik site dist/ klasöründe.');
