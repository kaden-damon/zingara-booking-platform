// Guest and WKWebView share a versioned, single-use, display-only handoff.
// No data is read from URLs, storage, cookies or a booking endpoint.
import { zones } from './model.js'

const channel = 'zingara.tent.v1'
const native = parent === window && window.webkit?.messageHandlers?.zingaraTent
const framed = parent !== window

function send(type, session, zone) {
  const packet = { channel, type, session, ...(zone ? { zone } : {}) }
  if (framed) parent.postMessage(packet, location.origin)
  else if (native) native.postMessage(packet)
}

function connect() {
  return new Promise((resolve, reject) => {
    if (!framed && !(native && isSecureContext)) return reject(new Error('Missing host'))
    const timer = setTimeout(() => stop(new Error('No booking context')), 12000)
    function stop(error) {
      clearTimeout(timer)
      removeEventListener('message', receive)
      if (!framed) delete window.zingaraTentContext
      if (error) reject(error)
    }
    function receive(event) {
      if (event.source === parent && event.origin === location.origin) accept(event.data)
    }
    function accept(data) {
      if (data?.channel !== channel || data.type !== 'context') return
      const { session, context } = data
      const valid = typeof session === 'string' && session.length >= 32 &&
        Number.isSafeInteger(context?.showId) && context.showId > 0 &&
        ['cape-town', 'johannesburg'].includes(context.venue) &&
        typeof context.date === 'string' && typeof context.time === 'string' &&
        typeof context.label === 'string' && context.label.length <= 100 &&
        Number.isSafeInteger(context.guests) && context.guests > 0 && context.currency === 'ZAR' &&
        Array.isArray(context.offers) && context.offers.length <= zones.length &&
        context.offers.every(o => zones.some(z => z.id === o?.zone) &&
          typeof o.price === 'string' && typeof o.availability === 'string' &&
          typeof o.allowed === 'boolean' && (!o.allowed || (Number.isSafeInteger(o.cents) && o.cents > 0))) &&
        new Set(context.offers.map(o => o.zone)).size === context.offers.length
      if (!valid) {
        send('error', session)
        return stop(new Error('Invalid booking context'))
      }
      stop()
      const offer = id => context.offers.find(o => o.zone === id) ??
        { price: '—', availability: 'Unavailable', allowed: false }
      let done = false
      resolve({
        label: context.label, selected: context.selected, offer,
        presented: () => send('presented', session),
        finish(id) {
          if (done || (id && !offer(id).allowed)) return
          done = true
          send(id ? 'select' : 'cancel', session, id)
        },
      })
    }
    if (framed) addEventListener('message', receive)
    else window.zingaraTentContext = accept
    send('ready')
  })
}

export const tickets = await connect().catch(() => {
  document.querySelector('main').textContent = 'Open Enter the Tent from your show’s seating choices.'
  return null
})
if (!tickets) throw new Error('Guest viewer requires a booking host')
