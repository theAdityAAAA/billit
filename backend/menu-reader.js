import Anthropic from '@anthropic-ai/sdk';
import { betaJSONSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/beta/json-schema';

const object = properties => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const FORMAT = betaJSONSchemaOutputFormat(object({
  items: {
    type: 'array',
    items: object({
      category: { type: 'string', description: 'Section heading the item is under. "Menu" if there is none.' },
      name: { type: 'string' },
      description: { type: 'string', description: 'Description printed on the menu, or empty.' },
      diet: { type: 'string', enum: ['', 'egg', 'eggless'], description: 'Only if the menu says so for this item or its section. Otherwise empty.' },
      prices: {
        type: 'array',
        items: object({
          size: { type: 'string', description: 'Size or weight for this price, like "500 g". Empty if the item has one price and no size.' },
          rupees: { type: 'number' },
        }),
      },
    }),
  },
}));

const PROMPT = `This photo was uploaded by a shop owner in India who wants its menu in their ordering app. List every item for sale, in the order printed.

- Copy names as printed, including spelling. Write Hindi or Marathi names in their own script.
- When a table has sizes or weights as columns, give each item one price per column that has a price.
- The shop will charge what you return. If a price is missing, cut off or hard to read, leave it out instead of guessing. Still list the item, with an empty prices list if needed.
- Leave out phone numbers, offers, taxes and anything else that is not an item.
- If the photo is not a menu or price list, return no items.`;

export class ReaderError extends Error {}
let client;

export async function readMenu(jpegBase64) {
  let reply;
  try {
    client ??= new Anthropic({ timeout: 90_000, maxRetries: 1 });
    reply = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      // If a safety check wrongly declines a menu, the API retries it on another model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: FORMAT },
      messages: [{
        role: 'user',
        content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpegBase64 } }, { type: 'text', text: PROMPT }],
      }],
    });
  } catch (e) {
    console.error('Menu photo failed:', e.message);
    if (e instanceof Anthropic.RateLimitError) throw new ReaderError('Photo reading is busy. Please try again in a minute.');
    if (e instanceof Anthropic.BadRequestError) throw new ReaderError('This photo could not be read. Try another photo, or paste the menu as text.');
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError || !(e instanceof Anthropic.APIError)) {
      throw new ReaderError('Photo reading is not set up yet. You can paste the menu as text instead.');
    }
    throw new ReaderError('Photo reading is not working right now. Try again, or paste the menu as text.');
  }
  if (reply.stop_reason === 'max_tokens') throw new ReaderError('This menu is too long for one photo. Take one photo of each section.');
  let menu;
  try { menu = FORMAT.parse(reply.content.filter(b => b.type === 'text').map(b => b.text).join('')); } catch {}
  if (reply.stop_reason === 'refusal' || !menu) throw new ReaderError('This photo could not be read. Try another photo, or paste the menu as text.');
  return menu.items.map(i => ({
    category: i.category || 'Menu', name: i.name, description: i.description, diet: i.diet,
    variants: i.prices.map(p => ({ label: p.size, price: p.rupees })),
  }));
}
