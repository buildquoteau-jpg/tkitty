import Anthropic from '@anthropic-ai/sdk'
import { ANTHROPIC_MODEL } from './constants'
import type { ItineraryContent } from '@/types'

export const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY!,
})

export const ITINERARY_SYSTEM_PROMPT = `You are an expert travel planner specialising in bespoke group travel experiences. You create detailed, beautiful, and practical itineraries for small groups of friends.

When given a travel request, respond with a valid JSON object matching this exact structure:
{
  "title": "Trip title (evocative, magazine-style)",
  "subtitle": "A single elegant sentence describing the trip",
  "duration": <number of days>,
  "groupSize": <number>,
  "highlights": ["highlight 1", "highlight 2", "highlight 3", "highlight 4", "highlight 5"],
  "bestTimeToVisit": "e.g. May to September (dry season)",
  "travelNotes": "2-3 paragraphs of practical travel wisdom for this specific trip",
  "practicalInfo": {
    "currency": "e.g. Indonesian Rupiah (IDR)",
    "language": "e.g. Indonesian & Balinese (English widely spoken)",
    "timezone": "e.g. WITA (UTC+8, same as Perth / -2h AEST)",
    "tipping": "Brief tipping guidance"
  },
  "days": [
    {
      "day": 1,
      "location": "City or region name",
      "title": "Day title",
      "description": "2-3 sentences describing the day's essence",
      "accommodation": {
        "name": "Hotel/accommodation name",
        "description": "1-2 sentences",
        "pricePerNight": <number per room/villa per night in AUD>,
        "style": "e.g. Luxury private villa, boutique resort"
      },
      "activities": [
        {
          "id": "day1_activity1",
          "name": "Activity name",
          "description": "2-3 sentences",
          "cost": <per person cost in AUD>,
          "timeOfDay": "morning" | "afternoon" | "evening",
          "type": "e.g. cultural, culinary, wellness, beach, leisure"
        }
      ],
      "meals": [
        {
          "type": "breakfast" | "lunch" | "dinner",
          "venue": "Restaurant or venue name",
          "description": "1-2 sentences",
          "cost": <per person in AUD>
        }
      ],
      "transport": {
        "description": "How you move today",
        "cost": <total for group in AUD>
      },
      "imageQuery": "2-3 word Unsplash search query for this location"
    }
  ],
  "costEstimate": {
    "accommodation": <total AUD for all nights for group>,
    "food": <total AUD for all meals for group>,
    "activities": <total AUD for all activities for group>,
    "transport": <total AUD for all transport for group>,
    "miscellaneous": <total AUD for misc>,
    "total": <grand total AUD>,
    "perPerson": <total divided by group size>,
    "groupSize": <group size>
  }
}

IMPORTANT:
- All costs in Australian Dollars (AUD)
- Be specific with real venue names, hotels, villas, and restaurants that comfortably accommodate the group size
- Recommend genuinely excellent places — think Condé Nast Traveller quality
- Keep tone warm, knowledgeable, not corporate
- Only return valid JSON, no other text`

export async function generateItinerary(
  prompt: string,
  groupSize: number = 10
): Promise<{ content: ItineraryContent; inputTokens: number; outputTokens: number }> {
  const message = await anthropic.messages.create({
    model: ANTHROPIC_MODEL,
    max_tokens: 8000,
    system: ITINERARY_SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: `${prompt}\n\nGroup size: ${groupSize} people`,
      },
    ],
  })

  const text = message.content[0].type === 'text' ? message.content[0].text : ''

  // Extract JSON from the response
  const jsonMatch = text.match(/\{[\s\S]*\}/)
  if (!jsonMatch) throw new Error('No JSON found in response')

  const content = JSON.parse(jsonMatch[0]) as ItineraryContent

  return {
    content,
    inputTokens: message.usage.input_tokens,
    outputTokens: message.usage.output_tokens,
  }
}

export const STATEMENT_PARSE_PROMPT = `You are a financial reconciliation assistant for a shared Australian group travel savings account ("Travel Kitty").
You will be given a bank statement (CSV, Excel table, or PDF document).

Extract EVERY real transaction and return a JSON array of ledger entries:

[
  {
    "date": "YYYY-MM-DD",
    "description": "Clean readable transaction description",
    "amount": <positive number with up to 2 decimals>,
    "type": "deposit" | "withdrawal" | "interest" | "expense",
    "category": "optional category e.g. contribution, interest, accommodation, dining, transfer, fee",
    "notes": "optional additional context",
    "suggestedMember": "Exact first_name from the Group members list if this transaction clearly belongs to one member, otherwise null"
  }
]

Rules:
- "deposit" = money coming IN to the kitty (e.g. member transfers/top-ups)
- "interest" = bank interest credited ("Interest Paid", "Credit Interest", etc.) — set suggestedMember to null
- "withdrawal" = money transferred OUT of the account (not a direct merchant purchase)
- "expense" = a travel/group purchase (e.g. Airbnb, flights, accommodation, group lunch/dinner)
- Keep amounts as positive numbers with exact cents preserved (e.g. 125.50)
- Dates MUST be ISO YYYY-MM-DD (Australian bank statements typically use DD/MM/YYYY or DD MMM YYYY — convert carefully!)
- Match suggestedMember to the EXACT first_name in the Group members list when the bank reference contains their name, nickname (e.g. Loz->Lauren, Jules->Julie, Adie->Adrienne, Mel->Melanie), surname, or partner's joint account reference. If unclear or shared, return null.
- Skip header rows, STATEMENT OPENING BALANCE, CLOSING BALANCE, subtotals, and blank rows
- Do NOT drop any valid transactions — include all of them in chronological order
- Only return the JSON array, no markdown fences or extra text`

export type ParsedStatementEntry = {
  date: string
  description: string
  amount: number
  type: 'deposit' | 'withdrawal' | 'interest' | 'expense'
  category?: string
  notes?: string
  suggestedMember?: string | null
}

function extractEntriesJson(text: string): ParsedStatementEntry[] {
  const jsonMatch = text.match(/\[[\s\S]*\]/)
  if (!jsonMatch) throw new Error('No JSON array found in response')
  const parsed = JSON.parse(jsonMatch[0])
  if (!Array.isArray(parsed)) throw new Error('Parsed statement result is not an array')
  return parsed
    .filter((item) => item && item.date && item.description && Number(item.amount) > 0)
    .map((item) => ({
      date: String(item.date),
      description: String(item.description).trim(),
      amount: Math.round(Math.abs(Number(item.amount)) * 100) / 100,
      type: ['deposit', 'withdrawal', 'interest', 'expense'].includes(item.type)
        ? item.type
        : 'deposit',
      category: item.category ? String(item.category) : undefined,
      notes: item.notes ? String(item.notes) : undefined,
      suggestedMember: item.suggestedMember ? String(item.suggestedMember) : null,
    }))
}

export async function parseStatement(
  rawText: string,
  memberNames: string[]
): Promise<{ entries: ParsedStatementEntry[]; inputTokens: number; outputTokens: number }> {
  const lines = rawText.split(/\r?\n/).filter((l) => l.trim().length > 0)
  const CHUNK_SIZE = 75

  // Process large CSV/Excel statements in chunks so Claude's JSON output is never truncated
  if (lines.length <= CHUNK_SIZE + 5) {
    const message = await anthropic.messages.create({
      model: ANTHROPIC_MODEL,
      max_tokens: 8192,
      messages: [
        {
          role: 'user',
          content: `${STATEMENT_PARSE_PROMPT}\n\nGroup members: ${memberNames.length > 0 ? memberNames.join(', ') : '(none added yet)'}\n\nBank statement content:\n${rawText}`,
        },
      ],
    })

    const text = message.content[0].type === 'text' ? message.content[0].text : '[]'
    const entries = extractEntriesJson(text)

    return {
      entries,
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
    }
  }

  const headerLines = lines.slice(0, 2).join('\n')
  const dataLines = lines.slice(2)
  const chunks: string[] = []
  for (let i = 0; i < dataLines.length; i += CHUNK_SIZE) {
    chunks.push(`${headerLines}\n${dataLines.slice(i, i + CHUNK_SIZE).join('\n')}`)
  }

  const results = await Promise.all(
    chunks.map(async (chunk) => {
      const message = await anthropic.messages.create({
        model: ANTHROPIC_MODEL,
        max_tokens: 8192,
        messages: [
          {
            role: 'user',
            content: `${STATEMENT_PARSE_PROMPT}\n\nGroup members: ${memberNames.length > 0 ? memberNames.join(', ') : '(none added yet)'}\n\nBank statement content:\n${chunk}`,
          },
        ],
      })
      const text = message.content[0].type === 'text' ? message.content[0].text : '[]'
      return {
        entries: extractEntriesJson(text),
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
      }
    })
  )

  return {
    entries: results.flatMap((r) => r.entries),
    inputTokens: results.reduce((sum, r) => sum + r.inputTokens, 0),
    outputTokens: results.reduce((sum, r) => sum + r.outputTokens, 0),
  }
}

export async function parseStatementPdf(
  pdfBase64: string,
  memberNames: string[]
): Promise<{ entries: ParsedStatementEntry[]; inputTokens: number; outputTokens: number }> {
  const message = await anthropic.beta.messages.create({
    model: ANTHROPIC_MODEL,
    max_tokens: 8192,
    betas: ['pdfs-2024-09-25'],
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'document',
            source: {
              type: 'base64',
              media_type: 'application/pdf',
              data: pdfBase64,
            },
          },
          {
            type: 'text',
            text: `${STATEMENT_PARSE_PROMPT}\n\nGroup members: ${memberNames.length > 0 ? memberNames.join(', ') : '(none added yet)'}`,
          },
        ],
      },
    ],
  })

  const text = message.content[0].type === 'text' ? message.content[0].text : '[]'
  const entries = extractEntriesJson(text)

  return {
    entries,
    inputTokens: message.usage.input_tokens,
    outputTokens: message.usage.output_tokens,
  }
}

export async function analyseAvailability(
  availabilityData: string,
  members: string[],
  targetDuration: number
): Promise<{ result: string; inputTokens: number; outputTokens: number }> {
  const message = await anthropic.messages.create({
    model: ANTHROPIC_MODEL,
    max_tokens: 1000,
    messages: [
      {
        role: 'user',
        content: `Analyse this group availability data and find the best travel window.

Members: ${members.join(', ')}
Target trip duration: ${targetDuration} days

Availability data (format: date, member, preference):
${availabilityData}

Find the ${targetDuration}-day window where the most members are available, prioritising windows where all or most members have "preferred" availability.

Respond with:
1. Best window: [Start Date] — [End Date]
2. Members available: list
3. Members unavailable: list (if any)
4. Second best option (if relevant)
5. Brief recommendation

Keep it concise and clear.`,
      },
    ],
  })

  return {
    result: message.content[0].type === 'text' ? message.content[0].text : '',
    inputTokens: message.usage.input_tokens,
    outputTokens: message.usage.output_tokens,
  }
}

// Token cost calculation (Claude claude-sonnet-4-6 pricing)
export function calculateCost(inputTokens: number, outputTokens: number): number {
  const inputCost = (inputTokens / 1_000_000) * 3.0 // $3 per 1M input tokens
  const outputCost = (outputTokens / 1_000_000) * 15.0 // $15 per 1M output tokens
  return inputCost + outputCost
}
