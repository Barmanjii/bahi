/**
 * Works out a readable name from an Indian bank's narration. The rules only
 * strip what is clearly plumbing, so an odd narration stays recognisable.
 */

const KNOWN: [RegExp, string][] = [
  [/netflix/i, 'Netflix'], [/spotify/i, 'Spotify'], [/hotstar|jiostar/i, 'JioHotstar'],
  [/youtube/i, 'YouTube'], [/google\s*(play|one|cloud|india|services)|playstore/i, 'Google'],
  [/apple\s*(media|services|com)/i, 'Apple'], [/amazon\s*prime|prime\s*video/i, 'Amazon Prime'],
  [/amazon|amzn/i, 'Amazon'], [/flipkart/i, 'Flipkart'], [/myntra/i, 'Myntra'],
  [/instamart/i, 'Swiggy Instamart'], [/swiggy/i, 'Swiggy'], [/zomato/i, 'Zomato'],
  [/blinkit|grofers/i, 'Blinkit'], [/zepto/i, 'Zepto'], [/bigbasket/i, 'BigBasket'],
  [/avenue super|dmart/i, 'DMart'], [/\buber\b/i, 'Uber'], [/\bola\b|olacabs/i, 'Ola'], [/rapido/i, 'Rapido'],
  [/irctc/i, 'IRCTC'], [/makemytrip/i, 'MakeMyTrip'], [/airtel/i, 'Airtel'], [/\bjio\b|reliance jio/i, 'Jio'],
  [/zerodha/i, 'Zerodha'], [/groww/i, 'Groww'], [/\bcred\b/i, 'CRED'], [/rentomojo|rento mojo/i, 'RentoMojo'],
  [/chatgpt|openai/i, 'ChatGPT'], [/claude|anthropic/i, 'Claude'], [/github/i, 'GitHub'],
  [/hdfc\s*ergo/i, 'HDFC ERGO'], [/bpcl|bharat petroleum/i, 'BPCL'], [/indian oil|iocl/i, 'IndianOil'],
]

const PLUMBING = /^(upi|imps|neft|rtgs|pcd|pos|ecom|ach|nach|mandate|dr|cr|p2m|p2a|si|recd|sent|bil|mmt|vps|ips|onl|inft|payment|visa|rupay|upi intent|axis|.*bank( ltd)?)$/i

/** A short name for whoever was paid or paid you. */
export function merchantOf(description: string): string {
  for (const [pattern, name] of KNOWN) if (pattern.test(description)) return name
  const parts = description
    .split(/[/|:]|\s-\s|-(?=[A-Z])/)
    .map((p) => p.replace(/[_*]+/g, ' ').replace(/\s+/g, ' ').trim())
  const name = parts.find((p) => /[a-z]{3}/i.test(p) && !PLUMBING.test(p) && !/\d{5}/.test(p) && !/@/.test(p))
  const text = (name ?? description).slice(0, 300).replace(/\s+\d+$/, '').slice(0, 40).trim()
  return /[a-z]/.test(text) ? text : text.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase())
}
