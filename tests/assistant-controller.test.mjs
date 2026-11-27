import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const source = readFileSync(new URL('../src/components/assistant-controller.ts', import.meta.url), 'utf8')
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText
const { createAssistantController } = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`)
function setup() {
 const api = createAssistantController(); const callbacks = []; const modes = []
 const detach = api.registerDriver({ start: (command, finish) => callbacks.push({command,finish}), cancel() {}, setAutonomous: value => modes.push(value) })
 return { api, callbacks, modes, detach }
}
test('missing driver and invalid targets settle immediately', async () => {
 const api = createAssistantController()
 assert.equal((await api.playAction('wink')).status, 'unavailable')
 assert.deepEqual(await api.flyTo({x:NaN,y:0}), {status:'cancelled',reason:'invalid-target'})
})
test('latest action cancels old action; late completion cannot settle new action', async () => {
 const {api,callbacks}=setup();const first=api.flyTo({x:20,y:30});const second=api.playAction('wink')
 assert.deepEqual(await first,{status:'cancelled',reason:'superseded'})
 callbacks[0].finish({status:'completed'});callbacks[1].finish({status:'completed'})
 assert.deepEqual(await second,{status:'completed'})
})
test('abort, completed signals and unmount cannot leave commands pending', async () => {
 const {api,callbacks,detach}=setup();const abort=new AbortController();const first=api.playAction('wink',{signal:abort.signal});abort.abort()
 assert.deepEqual(await first,{status:'cancelled',reason:'aborted'})
 const done=new AbortController();const second=api.playAction('wink',{signal:done.signal});callbacks[1].finish({status:'completed'});await second
 const third=api.playAction('wink');done.abort();callbacks[2].finish({status:'completed'});assert.equal((await third).status,'completed')
 const last=api.playAction('wink');detach();assert.deepEqual(await last,{status:'cancelled',reason:'unmounted'})
})
test('autonomous setting persists and does not cancel explicit command', async () => {
 const {api,callbacks,modes}=setup();const command=api.playAction('wink');api.setAutonomous(false)
 assert.equal(api.getAutonomous(),false);assert.equal(modes.at(-1),false)
 callbacks[0].finish({status:'completed'});assert.equal((await command).status,'completed')
})
