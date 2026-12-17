'use strict'

// Only allow commands
// that cannot jump past another subscriber or terminate the original script.
const events = new Map([
  ['ItemUsed', { type: 'Item', command: /^modifyWizform\.[01]\.[1-9]\d{0,8}$/ }],
  ['NpcInteraction', { type: 'Trigger', command: /^say\.[0-9A-F]{8}\.[01]$/ }],
  ['NpcModelReady', { type: 'Init', command: /^startActorEffect\.[01]$/ }],
  ['NpcDefeated', { type: 'Defeated', command: /^(?:playSound\.0|say\.[0-9A-F]{8}\.[01])$/ }]
])

function fields(value, allowed, where) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Expected object at ' + where)
  for (const key of Object.keys(value))
    if (!allowed.includes(key)) throw Error('Unknown field ' + key + ' at ' + where)
}

// Preserve authored order. A transformed fairy may match a later condition.
function transformations(pairs, fairies, where) {
  if (!Array.isArray(pairs) || !pairs.length || pairs.length > 1024 || !(fairies instanceof Set))
    throw Error('Invalid fairy transformations: ' + where)
  const seen = new Set()
  return pairs.flatMap(pair => {
    if (!Array.isArray(pair) || pair.length !== 2 ||
        !pair.every(n => Number.isInteger(n) && fairies.has(n)) || seen.has(pair[0]))
      throw Error('Invalid or duplicate fairy mapping: ' + where)
    const [from, to] = pair
    seen.add(from)
    return ['ifIsWizform.' + from, 'modifyWizform.7.' + to, 'endIf']
  })
}

function compose(catalog, mods) {
  if (!Array.isArray(mods) || !mods.length) throw Error('No event mods supplied')
  const slots = new Map(catalog.scripts.map(s => [s.type + ':' + s.uid, s]))
  const owners = new Set()
  const groups = new Map(), quests = new Set()
  for (const mod of mods) {
    fields(mod, ['version', 'modId', 'handlers'], 'event mod')
    const { version, modId, handlers } = mod
    if (version !== 1 || typeof modId !== 'string' || !/^[a-z0-9][a-z0-9.-]{0,63}$/.test(modId)
        || !Array.isArray(handlers) || !handlers.length)
      throw Error('Invalid v1 event mod: ' + modId)
    if (owners.has(modId)) throw Error('Duplicate mod: ' + modId)
    owners.add(modId)
    const generated=new Map()
    const queue=[...handlers]
    for (const handler of queue) {
      fields(handler, ['event', 'uid', 'expected', 'order', 'commands', 'when', 'quest', 'transformations'], modId)
      const { event, uid, expected, order = 0, commands = [] } = handler
      const where = modId + ' / ' + event + ' / ' + uid
      const spec = events.get(event)
      if (!spec) throw Error('Unsupported event: ' + where)
      const slot = slots.get(spec.type + ':' + uid)
      if (typeof uid !== 'string' || !/^[0-9A-F]{8}$/.test(uid) || !slot)
        throw Error('Missing native script: ' + where)
      const base = slot.source.replaceAll('\r\n', '\n')
      if (typeof expected !== 'string' || expected.replaceAll('\r\n', '\n') !== base)
        throw Error('Base script changed or expected missing: ' + where)
      if (handler.transformations !== undefined) {
        if (event !== 'ItemUsed' || handler.commands !== undefined || handler.quest !== undefined || handler.when !== undefined)
          throw Error('Expected only ItemUsed transformations: ' + where)
        generated.set(handler, transformations(handler.transformations, catalog.fairies, where))
      }
      if (!Number.isSafeInteger(order) || !Array.isArray(commands) || (!commands.length && !handler.quest && !generated.has(handler)))
        throw Error('Invalid order or commands: ' + where)
      for (const line of commands) {
        if (typeof line !== 'string' || !spec.command.test(line))
          throw Error('Unsupported event command at ' + where + ': ' + line)
      }
      let actions=generated.get(handler)||commands
      if (handler.quest!==undefined || handler.when!==undefined) {
        if(handler.quest!==undefined) {
          if(quests.has(uid))throw Error('Quest state conflict '+uid)
          quests.add(uid)
        }
        if(handler.quest?.defeat){
          const d=handler.quest.defeat
          const pair=require('./rules.cjs').linked(handler,commands,catalog)
          if(quests.has(d.uid))throw Error('Quest state conflict '+d.uid)
          quests.add(d.uid)
          const next={event:'NpcDefeated',uid:d.uid,expected:d.expected,order}
          generated.set(next,pair.defeat)
          queue.push(next)
          actions=pair.giver
        }else actions=require('./rules.cjs').interaction(handler,commands,catalog)
      }
      // Actor effects require the model. Never guess a branch or replace an existing effect.
      let offset = 0
      if (event === 'NpcModelReady') {
        const model = /^C\.[\w-]+\n/.exec(base)
        if (!model || /^(?:C|g)\./m.test(base.slice(model[0].length)))
          throw Error('Expected one leading model and no existing actor effect: ' + where)
        offset = model[0].length
      }
      if (!groups.has(slot.id)) groups.set(slot.id, { base, offset, subscribers: new Map() })
      const { subscribers } = groups.get(slot.id)
      if (subscribers.has(modId)) throw Error('Duplicate handler: ' + where)
      if (event === 'NpcModelReady' && (subscribers.size || commands.length !== 1))
        throw Error('Actor effect conflict: ' + [...subscribers.keys(),modId].join(', ') + ' / ' + uid)
      subscribers.set(modId, { modId, order, commands:actions })
    }
  }
  const scripts = []
  for (const id of [...groups.keys()].sort()) {
    const { base, offset, subscribers } = groups.get(id)
    const ordered = [...subscribers.values()].sort((a, b) =>
      a.order - b.order || (a.modId < b.modId ? -1 : a.modId > b.modId ? 1 : 0))
    const inserted = ordered.flatMap(s => s.commands).join('\n') + '\n'
    scripts.push({ id, expected: base, offset, source: base.slice(0,offset) + inserted + base.slice(offset) })
  }
  return { version: 1, scripts }
}

module.exports = { compose }
