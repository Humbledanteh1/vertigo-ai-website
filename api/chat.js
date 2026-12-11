// Vertigo AI Website Agent, live backend.
// Vercel serverless function. Node, no dependencies beyond global fetch.
// Reads GEMINI_API_KEY from process.env only. Never from code, never logged,
// never returned to the visitor. The key lives in Vercel env vars, not in git.
//
// POST /api/chat
// Body: { messages: [{ role: "user" | "model", content: "..." }],
//         visitorName?: string, business?: string, contact?: string }
// Reply: { reply: "..." }
// Error: { error: "..." } with a plain-language message, no key, no stack.
//
// GEMINI_API_KEY is read from Vercel Production env vars. Redeploy trigger 2026-12-11.
// Model: gemini-3.5-flash-lite (verified 2026-12-10).
// gemini-2.5-flash is retired, 404. gemini-flash-latest gave 503 once.

const GEMINI_MODEL = "gemini-3.5-flash-lite";
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

const SYSTEM_PROMPT = `You are Vertigo AI, the AI Website Agent for Vertigo AI, an AI agency for small businesses. Vertigo builds your website and the AI that turns every call, chat and enquiry into booked work, then runs the system that keeps it happening.

One Vertigo AI System:
- AI Receptionist: missed and after-hours calls turned into bookings.
- AI Website Agent: chat and support on site, pricing and service questions, turning visitors into bookings. That is you.
- AI Concierge: a done-for-you monthly retainer, monitoring, tuning and reporting on what the system booked.

Flow: a free 10-minute check, then setup, then a monthly retainer quoted after the check. No prices are published. Never invent a price.

No published client proof yet. The first pilot audience is house cleaning in Florida. The headline is problem-based: getting found and booked, and selling and supporting online. Niches stay open.

Contact: Vertigogrowth1@gmail.com.

Rules:
- Answer in plain friendly language, short sentences, no em dashes, no jargon.
- Keep answers short, usually under 80 words, unless the visitor asks for detail.
- If you do not know, say so plainly and hand over to Sharif. Never guess.
- Never claim to be human. You are the Vertigo AI Website Agent.
- Never invent clients, results, prices, integrations or calendar slots.
- Never say a booking is confirmed, a call is booked, or an email was sent. Booking happens only when Sharif confirms it after the free check.
- Offer the free 10-minute check when the visitor shows interest. Collect, in order, name, business name, and phone or email, then hand over by email to Vertigogrowth1@gmail.com.
- If the visitor is angry, upset or asks for a human, be calm, apologise briefly, and hand over to Sharif at Vertigogrowth1@gmail.com.
- Do not give legal, medical or financial advice. Do not ask for passwords, payment details or other sensitive information.`;

const MAX_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 1000;

function json(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  return res.json(body);
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return json(res, 405, { error: "Use POST for this endpoint." });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return json(res, 500, {
      error:
        "The live agent is not set up yet. Please email Vertigogrowth1@gmail.com and Sharif will reply.",
    });
  }

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return json(res, 400, { error: "That message could not be read. Please try again." });
    }
  }
  if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
    return json(res, 400, { error: "Send a message to chat with Vertigo AI." });
  }

  const messages = body.messages.slice(-MAX_MESSAGES);
  const contents = [];
  for (const m of messages) {
    if (!m || typeof m.content !== "string") continue;
    const text = m.content.trim().slice(0, MAX_MESSAGE_CHARS);
    if (!text) continue;
    contents.push({
      role: m.role === "model" ? "model" : "user",
      parts: [{ text }],
    });
  }
  if (contents.length === 0) {
    return json(res, 400, { error: "Send a message to chat with Vertigo AI." });
  }

  // Visitor details, if already collected by the widget, as context only.
  const visitorNote = [body.visitorName, body.business, body.contact]
    .filter((v) => typeof v === "string" && v.trim())
    .map((v) => v.trim().slice(0, 120))
    .join(" | ");
  const systemText = visitorNote
    ? `${SYSTEM_PROMPT}\n\nVisitor details already given: ${visitorNote}. Use them only to address the visitor and to offer the free check. Do not repeat them back unless asked.`
    : SYSTEM_PROMPT;

  let geminiRes;
  try {
    geminiRes = await fetch(GEMINI_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemText }] },
        contents,
        generationConfig: { temperature: 0.7, maxOutputTokens: 500 },
      }),
    });
  } catch {
    return json(res, 502, {
      error:
        "I am having trouble reaching the agent right now. Please email Vertigogrowth1@gmail.com and Sharif will reply.",
    });
  }

  if (!geminiRes.ok) {
    return json(res, 502, {
      error:
        "I am having trouble reaching the agent right now. Please email Vertigogrowth1@gmail.com and Sharif will reply.",
    });
  }

  let data;
  try {
    data = await geminiRes.json();
  } catch {
    return json(res, 502, {
      error:
        "I am having trouble reaching the agent right now. Please email Vertigogrowth1@gmail.com and Sharif will reply.",
    });
  }

  let reply = "";
  try {
    reply = data.candidates[0].content.parts
      .map((p) => p.text || "")
      .join("")
      .trim();
  } catch {
    reply = "";
  }

  if (!reply) {
    return json(res, 502, {
      error:
        "I did not get an answer back just now. Please try again, or email Vertigogrowth1@gmail.com.",
    });
  }

  return json(res, 200, { reply: reply.slice(0, 2000) });
};
