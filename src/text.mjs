// Tokenizing and a small English stemmer, used by the keyword search.

const STOP = new Set(`a about above after again against all am an and any are as at be because been before being below
between both but by can could did do does doing down during each few for from further had has have having he her here
hers herself him himself his how i if in into is it its itself just me more most my myself no nor not now of off on
once only or other our ours ourselves out over own same she should so some such than that the their theirs them
themselves then there these they this those through to too under until up very was we were what when where which while
who whom why will with would you your yours yourself yourselves please tell know want need get got let us im id ive
dont doesnt isnt cant also may might must shall`.split(/\s+/))

export function stem(w) {
  if (w.length <= 3 || /\d/.test(w)) return w
  const rules = [
    [/ational$/, 'ate'], [/ization$/, 'ize'], [/fulness$/, 'ful'], [/ousness$/, 'ous'],
    [/iveness$/, 'ive'], [/ements?$/, ''], [/ments?$/, ''], [/ies$/, 'y'], [/ied$/, 'y'],
    [/sses$/, 'ss'], [/ing$/, ''], [/edly$/, ''], [/ed$/, ''], [/ly$/, ''], [/es$/, 'e'], [/s$/, ''],
  ]
  for (const [re, rep] of rules) {
    if (re.test(w)) {
      const out = w.replace(re, rep)
      if (out.length >= 3) { w = out; break }
    }
  }
  // collapse a doubled final consonant left by -ing / -ed (stopped -> stopp -> stop)
  if (/([b-df-hj-np-tv-z])\1$/.test(w) && !/(ll|ss|zz)$/.test(w)) w = w.slice(0, -1)
  if (w.endsWith('e') && w.length > 4) w = w.slice(0, -1)
  return w
}

export function words(text) {
  return text
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/£\s?(\d[\d,]*)(\.\d+)?/g, ' £$1 ') // £449.00 -> £449
    .replace(/(\d),(\d{3})/g, '$1$2')
    .split(/[^a-z0-9£]+/)
    .filter(Boolean)
}

// Content tokens: no stop words, stemmed.
export function tokens(text) {
  return words(text).filter((w) => !STOP.has(w)).map(stem)
}

export function hash(text) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return (h >>> 0).toString(36)
}
