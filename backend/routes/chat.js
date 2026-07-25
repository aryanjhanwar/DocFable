const express = require('express');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const router = express.Router();

const { documentStore } = require('./upload');
const {
  buildChatPrompt,
  buildSummaryPrompt,
  buildFlashcardsPrompt,
  buildQuizPrompt,
  buildInsightsPrompt,
} = require('../utils/promptBuilder');

// ─── Gemini Client (fallback) ─────────────────────────────────────────────────
let genAI;
try {
  if (process.env.GEMINI_API_KEY) {
    genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  }
} catch (e) {
  console.warn('[Gemini] Client initialization failed:', e.message);
}

const GEMINI_MODEL  = () => process.env.GEMINI_MODEL        || 'gemini-2.0-flash-lite';
const OR_MODEL      = () => process.env.OPENROUTER_MODEL    || 'google/gemini-2.0-flash-exp:free';

// ─── Helper: Build prompt ─────────────────────────────────────────────────────
function buildPrompt(mode, docText, payload) {
  switch (mode) {
    case 'chat':       return buildChatPrompt(docText, payload.question);
    case 'summary':    return buildSummaryPrompt(docText, payload.summaryType || 'executive');
    case 'flashcards': return buildFlashcardsPrompt(docText, payload.count || 10);
    case 'quiz':       return buildQuizPrompt(docText, payload.quizType || 'mcq', payload.count || 5);
    case 'insights':   return buildInsightsPrompt(docText);
    default:           return buildChatPrompt(docText, payload.question || 'Summarize this document');
  }
}

// ─── OpenRouter streaming helper ─────────────────────────────────────────────
async function streamFromOpenRouter(prompt, mode, res) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  const model  = OR_MODEL();
  const temp   = (mode === 'quiz' || mode === 'flashcards') ? 0.3 : 0.7;

  const messages = [];
  if (prompt.system) messages.push({ role: 'system', content: prompt.system });
  messages.push({ role: 'user', content: prompt.user });

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization':  `Bearer ${apiKey}`,
      'Content-Type':   'application/json',
      'HTTP-Referer':   process.env.FRONTEND_URL || 'http://localhost:5173',
      'X-Title':        'DocFable',
    },
    body: JSON.stringify({
      model,
      messages,
      stream:     true,
      temperature: temp,
      max_tokens:  8192,
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`OpenRouter ${response.status}: ${text}`);
  }

  // Parse the SSE stream from OpenRouter (OpenAI format)
  const reader  = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop(); // keep incomplete line

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed === 'data: [DONE]') continue;
      if (!trimmed.startsWith('data: ')) continue;

      try {
        const json    = JSON.parse(trimmed.slice(6));
        const content = json.choices?.[0]?.delta?.content;
        if (content) {
          res.write(`data: ${JSON.stringify({ type: 'delta', content })}\n\n`);
        }
      } catch {
        // skip malformed chunk
      }
    }
  }
}

// ─── Gemini streaming helper ──────────────────────────────────────────────────
async function streamFromGemini(prompt, mode, res) {
  if (!genAI) throw new Error('Gemini client is not initialised. Check GEMINI_API_KEY.');

  const model = genAI.getGenerativeModel({
    model: GEMINI_MODEL(),
    systemInstruction: prompt.system,
    generationConfig: {
      temperature: (mode === 'quiz' || mode === 'flashcards') ? 0.3 : 0.7,
      maxOutputTokens: 8192,
    },
  });

  const result = await model.generateContentStream(prompt.user);

  for await (const chunk of result.stream) {
    const text = chunk.text();
    if (text) {
      res.write(`data: ${JSON.stringify({ type: 'delta', content: text })}\n\n`);
    }
  }
}

// ─── POST /api/chat ───────────────────────────────────────────────────────────
// Body: { sessionId, mode, question?, summaryType?, quizType?, count? }
router.post('/', async (req, res, next) => {
  try {
    const { sessionId, mode = 'chat', question, summaryType, quizType, count } = req.body;

    // Validate session
    if (!sessionId) {
      return res.status(400).json({ error: 'sessionId is required' });
    }

    const doc = documentStore.get(sessionId);
    if (!doc) {
      return res.status(404).json({ error: 'Session not found or expired. Please re-upload your PDF.' });
    }

    // Validate at least one API key is configured
    const hasOpenRouter = process.env.OPENROUTER_API_KEY && process.env.OPENROUTER_API_KEY !== 'your_openrouter_key_here';
    const hasGemini     = process.env.GEMINI_API_KEY     && process.env.GEMINI_API_KEY     !== 'your_gemini_api_key_here';

    if (!hasOpenRouter && !hasGemini) {
      return res.status(503).json({
        error: 'No AI API key configured. Add OPENROUTER_API_KEY (recommended) or GEMINI_API_KEY to your backend .env file.',
      });
    }

    // Build prompt
    const prompt = buildPrompt(mode, doc.text, { question, summaryType, quizType, count });

    // ─── SSE Headers ─────────────────────────────────────────────────────────
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    res.write(`data: ${JSON.stringify({ type: 'start', mode, filename: doc.filename })}\n\n`);

    // ─── Choose provider: OpenRouter takes priority ───────────────────────────
    if (hasOpenRouter) {
      console.log(`[Chat] Using OpenRouter → ${OR_MODEL()}`);
      await streamFromOpenRouter(prompt, mode, res);
    } else {
      console.log(`[Chat] Using Gemini → ${GEMINI_MODEL()}`);
      await streamFromGemini(prompt, mode, res);
    }

    res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
    res.end();

  } catch (err) {
    console.error('[Chat Error]', err.message);

    const is429 = err.message?.includes('429') ||
                  err.message?.toLowerCase().includes('quota') ||
                  err.message?.toLowerCase().includes('too many requests') ||
                  err.message?.toLowerCase().includes('rate limit');

    const userMessage = is429
      ? '⚠️ API quota exceeded. If using OpenRouter, visit https://openrouter.ai to check your limits. ' +
        'The free model (google/gemini-2.0-flash-exp:free) has limited RPM — wait a minute and try again.'
      : err.message;

    if (res.headersSent) {
      res.write(`data: ${JSON.stringify({ type: 'error', message: userMessage })}\n\n`);
      res.end();
    } else {
      res.status(is429 ? 429 : 500).json({ error: userMessage });
    }
  }
});

module.exports = router;
