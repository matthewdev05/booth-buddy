// api/organize.js
import { countUsage } from "../lib/redis.js";
import { sameSecret } from "../lib/secrets.js";
// A Vercel serverless function. It runs on Vercel's servers, not in the browser,
// so your API key stays secret. The web page sends your notes here, this file
// asks Claude to organize them, and sends back clean JSON.

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Use POST" });
  }

  // Anything other than text (a number, a list, an object) would crash .trim()
  // and show up as a confusing 500, so reject it clearly up front.
  const { code: rawCode = "", notes: rawNotes = "" } = req.body || {};
  if (typeof rawCode !== "string" || typeof rawNotes !== "string") {
    return res.status(400).json({ error: "Code and notes must be text" });
  }

  // Only people with the access code can use the AI (protects my API credit).
  const code = rawCode.trim().toUpperCase();
  if (process.env.ACCESS_CODE && !sameSecret(code, process.env.ACCESS_CODE.trim().toUpperCase())) {
    return res.status(401).json({ error: "Wrong access code" });
  }

  const notes = rawNotes.trim();
  if (!notes) {
    return res.status(400).json({ error: "No notes sent" });
  }

  // If the key was never added in Vercel, say so clearly instead of sending a
  // request that is sure to fail and showing a vague "AI request failed".
  if (!process.env.ANTHROPIC_API_KEY) {
    return res.status(500).json({ error: "The AI key is not set up on the server" });
  }

  const prompt = `You help a college student organize quick voice notes taken right after talking to a recruiter at AfroTech 2026, a tech conference in Houston. The notes may be messy dictated speech, or a rough live transcript of the whole conversation that includes the student’s own words. Pull out the details about the person the student met.


Notes:
"""${notes.slice(0, 12000)}"""

Reply with ONLY a JSON object, no other text, in exactly this shape.
Use "" for anything the notes don't say. Never invent names or facts.
{
  "name": "person's name",
  "company": "company",
  "role": "their job or team",
  "points": ["2-4 short key points they said"],
  "next": "the one next step",
  "linkedin": "a friendly LinkedIn connection note under 280 characters. It must say we met at AfroTech and mention one specific detail from the notes"
}`;

  try {
    const apiRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY, // set this in Vercel, never in code
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-haiku-5-5", // fast and cheap: a few cents covers hundreds of notes
        max_tokens: 2000,
        messages: [{ role: "user", content: prompt }],
      }),
    });

    const data = await apiRes.json();
    if (!apiRes.ok) {
      return res.status(502).json({ error: data?.error?.message || "AI request failed" });
    }

    // The reply can contain several blocks (for example, thinking). Keep only the text.
    const text = (data.content || [])
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("");

    // Pull out the JSON object, even if there's stray text around it.
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start === -1 || end === -1) {
      return res.status(502).json({ error: "AI reply had no JSON" });
    }
    let raw;
    try {
      raw = JSON.parse(text.slice(start, end + 1));
    } catch {
      return res.status(502).json({ error: "AI reply wasn't valid JSON" });
    }
    const contact = cleanContact(raw);

    // Count anonymous users and notes for the stats page.
    await countUsage(req.body?.uid);

    return res.status(200).json(contact);
  } catch (err) {
    return res.status(500).json({ error: "Something went wrong: " + err.message });
  }
}

// The AI usually follows the shape we ask for, but not always. Make sure the page
// always gets plain strings, at most 4 key points, and a LinkedIn note that fits
// LinkedIn's connection-note limit.
const LINKEDIN_MAX = 280;

export function cleanContact(raw) {
  const str = (v) => (typeof v === "string" ? v.trim() : "");
  const points = (Array.isArray(raw?.points) ? raw.points : [])
    .map(str)
    .filter(Boolean)
    .slice(0, 4);

  let linkedin = str(raw?.linkedin);
  if (linkedin.length > LINKEDIN_MAX) {
    const cut = linkedin.slice(0, LINKEDIN_MAX - 1);
    const lastSpace = cut.lastIndexOf(" ");
    linkedin = (lastSpace > 200 ? cut.slice(0, lastSpace) : cut) + "…";
  }

  return {
    name: str(raw?.name),
    company: str(raw?.company),
    role: str(raw?.role),
    points,
    next: str(raw?.next),
    linkedin,
  };
}
