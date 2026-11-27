import test from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const source = readFileSync(new URL('../src/lib/client-id.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
function load(crypto) {
  const context = { exports: {}, crypto }
  vm.runInNewContext(compiled, context)
  return context.exports.createClientId
}
test('HTTP without randomUUID uses random bytes and valid unique UUIDs', () => {
  const generate = load({ getRandomValues: bytes => webcrypto.getRandomValues(bytes) })
  const ids = Array.from({ length: 1000 }, generate)
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(new Set(ids).size, ids.length)
})
test('HTTPS keeps native UUID support', () => {
  assert.equal(load({ randomUUID: () => 'native-id' })(), 'native-id')
})
