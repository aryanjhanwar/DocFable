/**
 * promptBuilder.js
 * Builds system + user prompts for different interaction modes.
 */

const MAX_CONTEXT_CHARS = 250_000; // safety trim before sending to OpenAI

function truncateContext(text) {
  if (text.length <= MAX_CONTEXT_CHARS) return text;
  return text.slice(0, MAX_CONTEXT_CHARS) + '\n\n[...document truncated for context window...]';
}

// ─── System Prompt ────────────────────────────────────────────────────────────
const SYSTEM_PROMPT = `You are DocFable — an expert academic document assistant.
Your job is to help users understand research papers and PDF documents.

Rules:
- Answer ONLY using information from the uploaded document provided in the user message.
- If the information is not present in the document, clearly say "This information is not available in the uploaded document."
- Always structure your responses using Markdown (headings, bullet lists, tables, code blocks where appropriate).
- Be accurate, clear, and concise.
- For technical concepts, provide clear explanations that are accessible to the target audience.
- When generating lists, use consistent formatting.`;

// ─── Prompt Builders ──────────────────────────────────────────────────────────

function buildChatPrompt(docText, userQuestion) {
  return {
    system: SYSTEM_PROMPT,
    user: `## Document Content\n\n${truncateContext(docText)}\n\n---\n\n## User Question\n\n${userQuestion}`,
  };
}

function buildSummaryPrompt(docText, summaryType) {
  const instructions = {
    executive: `Generate a concise **Executive Summary** of this document.
Include:
- **Objective**: What is this paper/document about?
- **Key Findings**: Top 3-5 findings or conclusions
- **Significance**: Why does this matter?
- **Recommendations or Outcomes**: If any

Keep it professional and under 300 words.`,

    beginner: `Generate a **Beginner-Friendly Summary** of this document.
- Use simple language, avoid jargon
- Explain technical terms when they appear
- Use analogies where helpful
- Explain WHY this research matters in everyday terms
- Keep it engaging and accessible to a non-expert
- Aim for 250-400 words`,

    technical: `Generate a **Technical Summary** of this document for an expert audience.
Include:
- **Methodology**: Research methods, algorithms, or approaches used
- **Datasets/Tools**: Any datasets, tools, or frameworks mentioned
- **Key Results**: Quantitative and qualitative findings
- **Technical Contributions**: Novel ideas or improvements
- **Limitations**: Technical constraints or shortcomings
- **Future Work**: Suggested directions
Use proper technical terminology.`,

    bullets: `Generate a **Bullet Point Summary** of this document.
Format as clear, scannable bullet points covering:
- 📌 **Main Topic**: What is this about?
- 🎯 **Objectives**: What are the goals?
- 🔬 **Methods**: How was it done?
- 📊 **Key Results**: What were the findings?
- ✅ **Conclusions**: What was concluded?
- ⚠️ **Limitations**: What are the shortcomings?
- 🔮 **Future Work**: What comes next?

Use nested bullets for sub-points where appropriate.`,
  };

  const instruction = instructions[summaryType] || instructions.executive;

  return {
    system: SYSTEM_PROMPT,
    user: `## Document Content\n\n${truncateContext(docText)}\n\n---\n\n## Task\n\n${instruction}`,
  };
}

function buildFlashcardsPrompt(docText, count = 10) {
  return {
    system: SYSTEM_PROMPT,
    user: `## Document Content\n\n${truncateContext(docText)}\n\n---\n\n## Task

Generate exactly ${count} flashcards from this document for study/revision purposes.

Format each flashcard EXACTLY as follows (this is critical for parsing):

**Q1:** [Question]
**A1:** [Answer]

**Q2:** [Question]
**A2:** [Answer]

...and so on up to Q${count}.

Rules:
- Questions should test key concepts, definitions, methodologies, and findings
- Answers should be concise but complete (1-3 sentences)
- Cover diverse topics from across the entire document
- Vary question types (definition, application, comparison, analysis)`,
  };
}

function buildQuizPrompt(docText, quizType = 'mcq', count = 5) {
  const mcqInstruction = `Generate ${count} Multiple Choice Questions (MCQ) from this document.

Format EXACTLY as follows:

**Q1:** [Question]
- A) [Option A]
- B) [Option B]
- C) [Option C]
- D) [Option D]
**Answer:** [Correct letter, e.g., B]
**Explanation:** [Brief explanation of why this is correct]

**Q2:** [Question]
...and so on.

Rules:
- Make distractors plausible but clearly wrong to an informed reader
- Cover different sections and topics of the document
- Vary difficulty levels`;

  const shortAnswerInstruction = `Generate ${count} Short Answer Questions from this document.

Format EXACTLY as follows:

**Q1:** [Question]
**Model Answer:** [Ideal answer in 2-4 sentences]

**Q2:** [Question]
**Model Answer:** [Ideal answer]

...and so on.

Rules:
- Questions should require understanding, not just recall
- Model answers should be comprehensive yet concise
- Cover key concepts, methodology, findings, and implications`;

  const instruction = quizType === 'mcq' ? mcqInstruction : shortAnswerInstruction;

  return {
    system: SYSTEM_PROMPT,
    user: `## Document Content\n\n${truncateContext(docText)}\n\n---\n\n## Task\n\n${instruction}`,
  };
}

function buildInsightsPrompt(docText) {
  return {
    system: SYSTEM_PROMPT,
    user: `## Document Content\n\n${truncateContext(docText)}\n\n---\n\n## Task

Analyze this document and extract the following key insights. Use clear Markdown formatting:

## 🎯 Main Contributions
List the primary novel contributions or key points of this document.

## ✅ Advantages & Strengths
What does this work do well? What are its strong points?

## ⚠️ Limitations & Weaknesses
What are the acknowledged or apparent limitations, constraints, or weaknesses?

## 🔮 Future Scope
What future work is suggested or implied? What directions could this open up?

## 📊 Key Statistics & Numbers
List any important numerical findings, metrics, percentages, or data points mentioned.

## 🔑 Key Terminology
Define the most important domain-specific terms used in the document (max 8 terms).`,
  };
}

module.exports = {
  buildChatPrompt,
  buildSummaryPrompt,
  buildFlashcardsPrompt,
  buildQuizPrompt,
  buildInsightsPrompt,
};
