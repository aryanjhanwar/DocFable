require('dotenv').config();

const key   = process.env.OPENROUTER_API_KEY;
const model = process.env.OPENROUTER_MODEL || 'google/gemini-2.0-flash-exp:free';

console.log('Key starts with:', key?.slice(0, 20));
console.log('Model:', model);
console.log('Testing OpenRouter...\n');

(async () => {
  try {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${key}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'http://localhost:5173',
        'X-Title': 'DocFable',
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'Say "hello" in one word only.' }],
        stream: false,
        max_tokens: 10,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      console.error('❌ HTTP', res.status);
      console.error(JSON.stringify(data, null, 2));
    } else {
      console.log('✅ Success! Reply:', data.choices?.[0]?.message?.content);
    }
  } catch (e) {
    console.error('❌ Fetch error:', e.message);
  }
})();
