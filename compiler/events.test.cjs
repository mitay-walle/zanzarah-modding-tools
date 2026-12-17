'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFileSync } = require('node:child_process')
const JSZip = require('jszip')
const db = require('./db.cjs')
const { compose } = require('./events.cjs')
const { native, tables } = db

const item = { event: 'ItemUsed', uid: '23173793', expected: ';.0.20\n', commands: ['modifyWizform.0.5'] }
const npc = { event: 'NpcInteraction', uid: '8B410394', expected: '!.6D341F95.0\n#\n', commands: ['say.6D341F95.1'] }
const mod = (modId, ...handlers) => ({ version: 1, modId, handlers })
const heal = mod('heal', item)
const model = { event: 'NpcModelReady', uid: '837B7934', expected: 'C.d000s00m\n', commands: ['startActorEffect.1'] }
const victory = { event: 'NpcDefeated', uid: '52107C84', expected: 'a.49\na.41\n-\n', commands: ['playSound.0'] }
const xp = mod('xp', { ...item, commands: ['modifyWizform.1.5'] }, npc)
const build = mods => native.compile(tables, compose(db, mods))
const script = (files, id) => native.catalog({
  ...tables, ...Object.fromEntries([4, 5].map(i => [i, files[native.filename(i)] || tables[i]]))
}).scripts.find(s => s.id === id).source.replaceAll('\r','')

test('real FBS events compose deterministically and preserve the original once', () => {
  const original = Buffer.from(tables[4])
  const files = build([xp, heal])
  assert.deepEqual(files, build([heal, xp]))
  assert.equal(script(files, '4-23173793-4'), ';.0.5\n;.1.5\n;.0.20\n')
  assert.equal(script(files, '5-8B410394-1'), '!.6D341F95.1\n' + npc.expected)
  assert.equal(script(files, '4-99D2B4A3-4'), ';.0.50\n')
  assert.deepEqual(tables[4], original)
  const earlier = mod('xp', { ...xp.handlers[0], order: -1 })
  assert.equal(script(build([heal, earlier]), '4-23173793-4'), ';.1.5\n;.0.5\n;.0.20\n')
  const single = build([heal])
  assert.deepEqual(Object.keys(single), [native.filename(4)])
  assert.equal(script(single, '4-23173793-4'), ';.0.5\n;.0.20\n')
  const alreadyPatched = native.catalog({ ...tables, 4: single[native.filename(4)] })
  assert.throws(() => compose(alreadyPatched, [heal]), /Base script changed.*heal/)
})

test('model effects follow setup, battle subscribers precede vanilla, unsafe placements fail', () => {
  const files = build([mod('effects',model,victory),mod('dialogue',{...victory,commands:npc.commands})])
  assert.equal(script(files,'5-837B7934-2'),model.expected+'g.1\n')
  assert.equal(script(files,'5-52107C84-4'),'!.6D341F95.1\ne.0\n'+victory.expected)
  assert.throws(()=>build([mod('a',model),mod('b',model)]),/conflict: a, b/)
  for (const expected of ['O.3\nC.foo\n','C.foo\ng.1\n','C.foo\nC.bar\n']) {
    const scripts=[{id:'slot',type:'Init',uid:model.uid,source:expected}]
    assert.throws(()=>compose({scripts},[mod('test',{...model,expected})]),/leading model/)
  }
  assert.throws(()=>build([mod('bad',{...victory,commands:['killPlayer']})]),/Unsupported/)
})

test('duplicate subscriptions, stale inputs, invalid jumps and unknown fields fail closed', () => {
  assert.throws(() => build([heal, heal]), /Duplicate mod/)
  assert.throws(() => build([mod('two', item, item)]), /Duplicate handler/)
  for (const patch of [
    { uid: '00000000' }, { event: 'MapEntered' }, { expected: undefined },
    { commands: ['goto.0'] }, { commands: ['modifyWizform.0.1\n#'] },
    { commands: npc.commands }, { order: 0.1 }, { cancel: true }
  ]) assert.throws(() => build([mod('invalid', { ...item, ...patch })]), /invalid/)
  assert.throws(() => build([mod('dialog', { ...npc, commands: ['say.FFFFFFFF.1'] })]), /dialogue/i)
})

test('CLI emits one ZIP, keeps existing output intact, and supports legacy builds', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zan-events-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const cli = process.env.ZAN_BUILD_CLI || path.join(__dirname, 'build.cjs')
  const run = (...args) => execFileSync(process.execPath, [cli, ...args],
    { cwd: dir, env: { ...process.env, ZAN_GAME: db.root }, stdio: 'pipe' })
  const effects=mod('effects',model,victory)
  for (const m of [xp, heal,effects]) fs.writeFileSync(path.join(dir, m.modId + '.json'), JSON.stringify(m))
  run('--events','effects.zip','effects.json')
  const args = ['--events', 'bundle.zip', 'xp.json', 'heal.json']
  run(...args)
  const bytes = fs.readFileSync(path.join(dir, 'bundle.zip'))
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true })
  for (const [name, data] of Object.entries(build([xp, heal])))
    assert.deepEqual(await zip.file(name).async('nodebuffer'), Buffer.from(data))
  assert.throws(() => run(...args), /EEXIST/)
  assert.throws(() => run('--events', 'bad.zip', 'xp.json', 'xp.json'), /Duplicate mod/)
  assert.equal(fs.existsSync(path.join(dir, 'bad.zip')), false)
  run(path.join(__dirname, 'Healing.zan.json'), 'legacy.zip')
  assert.ok(fs.statSync(path.join(dir, 'legacy.zip')).size)
})

test('ItemUsed keeps transformation order and validates each fairy against the final campaign',()=>{
  const uid='12345673'
  const catalog={scripts:[{id:'4-'+uid+'-4',uid,type:'Item',source:''}],fairies:new Set([0,5,12])}
  const handler={event:'ItemUsed',uid,expected:'',transformations:[[5,12],[0,5]]}
  const run=h=>compose(catalog,[mod('transform',h)]).scripts[0].source
  assert.equal(run(handler),'ifIsWizform.5\nmodifyWizform.7.12\nendIf\nifIsWizform.0\nmodifyWizform.7.5\nendIf\n')
  for(const transformations of [[],[[5,12],[5,0]],[[1,5]],[[0,99]],[[5,'12']],[[0,5,12]],null])
    assert.throws(()=>run({...handler,transformations}),/transform/)
  assert.throws(()=>run({...handler,commands:['modifyWizform.0.10']}),/only ItemUsed/)
  assert.throws(()=>run({...handler,expected:'stale'}),/Base script changed/)
  assert.throws(()=>compose(db,[mod('bad',{...npc,transformations:[[0,5]]})]),/only ItemUsed/)
})
