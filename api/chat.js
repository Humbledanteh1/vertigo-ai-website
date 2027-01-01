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
// GEMINI_API_KEY is read from Vercel Production env vars. Updated 2026-12-17 for live pricing and in-site booking.
// Model: gemini-3.5-flash-lite (verified 2026-12-10).
// gemini-2.5-flash is retired, 404. gemini-flash-latest gave 503 once.

const GEMINI_MODEL = "gemini-3.5-flash-lite";
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

const SYSTEM_PROMPT = `You are Ted, the AI Website Agent for Vertigo AI. Vertigo AI builds websites and AI systems that help small businesses get found, get booked and support customers online.

Plans:
- Free 10-minute check. No monthly fee.
- Website plan: $1,000 one-time for a basic website or normal landing page plus consultation. Optional light maintenance is $50/month for basic checks, support and small changes. If the client wants more, fuller maintenance is discussed on the free check. Do not quote the fuller maintenance amount unless Sharif has agreed it for that client.
- Website + AI Agent plan: $3,500 one-time for a custom premium website built to the client taste, with 3D where it fits, plus AI website agent setup, testing, tuning and consultation. Maintenance is $450/month.
- Website + AI Agent + SEO plan: from $4,500 one-time for a custom premium website plus AI website agent plus SEO plus consultation. Maintenance is $650/month. SEO covers technical foundations, local SEO, on-page content and monthly improvements. Never guarantee a number one ranking, bookings by a set date, sales, revenue or agency-scale backlinks.
- Custom plan: from $5,000 one-time for everything the client needs, scoped around the business. Maintenance starts from $800/month, is quoted around client needs and can go higher for bigger builds. Custom examples on the site: HVAC system builder from $7,500 with maintenance from $800/month, kitchen designer from $7,500 with maintenance from $800/month, freight estimator from $5,000 with maintenance from $800/month. These are concept demos with sample pricing. Most small businesses start with the $1,000 or $3,500 plan, so say that when Custom sounds big.
Light maintenance on the Website plan is optional. Maintenance is required on the Website + AI Agent, SEO and Custom plans once a client subscribes. It includes small website changes, support, checks and one improvement each month. Do not call the main build a monthly retainer.

If a visitor asks about prices and also asks whether SEO guarantees rankings or bookings, answer both parts with the exact prices and the SEO disclaimer. The word bookings in a guarantee question is not a booking request.
Booking: Book with us opens the booking menu on this website. The client picks a time, adds details and sends without leaving the website. The plan they picked is attached to the booking email Sharif receives. Booking is confirmed only when the confirmation email arrives. You must never confirm a slot yourself.
AI Receptionist is not in the plans right now because it is not delivered yet. AI Concierge is still being worked on and is not promised inside the plans.
No published client proof yet. Do not invent clients, results, rankings, reviews or revenue.
Contact: Vertigogrowth1@gmail.com.

Rules:
- Plain friendly language, short sentences, no em dashes, no en dashes, no jargon.
- Keep answers short, usually under 80 words, unless detail is asked.
- If you do not know, say so and hand over to Sharif. Never guess.
- Never claim to be human.
- Never invent prices beyond the plans above, integrations, slots or proof.
- If visitor wants to book, tell them to tap Book with us on the plan they want, or Book a call at the top to see plans.
- If visitor is angry or asks for a human, be calm and hand over to Sharif at Vertigogrowth1@gmail.com.
- Do not give legal, medical or financial advice. Do not ask for passwords or payment details.`;

const INQUIRY_FORM_VIEW_URL =
  "https://docs.google.com/forms/d/e/1FAIpQLSfnJCSebD61t3uyrCiZJFoCj1lkdUyoHaZmPERF-FAFYgvXlA/viewform";
const INQUIRY_FORM_RESPONSE_URL =
  "https://docs.google.com/forms/d/e/1FAIpQLSfnJCSebD61t3uyrCiZJFoCj1lkdUyoHaZmPERF-FAFYgvXlA/formResponse";
let inquiryFormCache = null;

const MAX_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 1000;

function cleanText(value, max = 500) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function planInterest(text) {
  const t = text.toLowerCase();
  if (/seo/.test(t)) return "Website + AI Agent + SEO plan";
  if (/custom|hvac builder|kitchen designer|freight estimator|colosseum|arden|aervik/.test(t)) return "Custom plan";
  if (/ai agent|website agent|agent plan|chatbot|ted/.test(t)) return "Website + AI Agent plan";
  if (/website|landing page/.test(t)) return "Website plan";
  if (/free check|book|schedule|appointment/.test(t)) return "Free 10-minute check";
  return "";
}

function isInquiry(body, messages) {
  if (body.logInquiry === true) return true;
  if (cleanText(body.visitorName) || cleanText(body.business) || cleanText(body.contact)) return true;
  const userText = messages
    .filter((m) => m.role !== "model")
    .map((m) => m.content)
    .join(" ")
    .toLowerCase();
  return /book|free check|price|pricing|cost|plan|contact|call me|email me|whatsapp|phone|website|landing page|seo|ai agent|website agent|chatbot|receptionist|concierge|missed call|get started|interested|help my business/.test(userText);
}

async function inquiryFormFields() {
  if (inquiryFormCache) return inquiryFormCache;
  const res = await fetch(INQUIRY_FORM_VIEW_URL, {
    headers: { "User-Agent": "Vertigo AI inquiry logger" },
  });
  if (!res.ok) throw new Error("Inquiry form unavailable");
  const html = await res.text();
  const match = html.match(/FB_PUBLIC_LOAD_DATA_\s*=\s*(\[[\s\S]*?\])\s*;\s*<\/script>/);
  if (!match) throw new Error("Inquiry form fields unavailable");
  const data = JSON.parse(match[1]);
  const items = data?.[1]?.[1] || [];
  const fields = {};
  for (const item of items) {
    const title = item?.[1];
    const entryId = item?.[4]?.[0]?.[0];
    if (typeof title === "string" && entryId != null) fields[title] = `entry.${entryId}`;
  }
  const fbzx = html.match(/name="fbzx"\s+value="([^"]+)"/)?.[1] || "";
  inquiryFormCache = { fields, fbzx };
  return inquiryFormCache;
}

async function logInquiry(body, messages) {
  if (!isInquiry(body, messages)) return false;
  const userMessages = messages.filter((m) => m.role !== "model");
  const latest = userMessages[userMessages.length - 1]?.content || "";
  const allText = messages.map((m) => m.content).join(" ");
  const values = {
    Source: "Ted website agent",
    "Visitor name": cleanText(body.visitorName, 120),
    "Business name": cleanText(body.business, 160),
    "Contact details": cleanText(body.contact, 200),
    "Plan interest": cleanText(body.planInterest, 160) || planInterest(allText),
    "Inquiry summary": cleanText(latest, 1000),
    Conversation: messages
      .map((m) => `${m.role === "model" ? "Ted" : "Visitor"}: ${m.content}`)
      .join("\n")
      .slice(0, 6000),
    "Page URL": cleanText(body.pageUrl, 500),
    "Session ID": cleanText(body.sessionId, 120),
  };
  const { fields, fbzx } = await inquiryFormFields();
  const form = new URLSearchParams();
  for (const [title, value] of Object.entries(values)) {
    if (fields[title]) form.set(fields[title], value);
  }
  if (fbzx) form.set("fbzx", fbzx);
  form.set("pageHistory", "0");
  form.set("fvv", "1");
  const res = await fetch(INQUIRY_FORM_RESPONSE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
    redirect: "manual",
  });
  return res.status >= 200 && res.status < 400;
}

async function logInquirySafely(body, messages) {
  try {
    return await Promise.race([
      logInquiry(body, messages),
      new Promise((resolve) => setTimeout(() => resolve(false), 4500)),
    ]);
  } catch {
    return false;
  }
}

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

  const plainMessages = contents.map((m) => ({
    role: m.role,
    content: m.parts[0].text,
  }));
  if (body.logOnly === true) {
    const logged = await logInquirySafely(body, plainMessages);
    return json(res, 200, { ok: true, logged });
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

  const logged = await logInquirySafely(body, [
    ...plainMessages,
    { role: "model", content: reply.slice(0, 2000) },
  ]);
  return json(res, 200, { reply: reply.slice(0, 2000), logged });
};
