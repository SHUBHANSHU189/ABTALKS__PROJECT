import { GoogleGenerativeAI } from '@google/generative-ai';
import dotenv from 'dotenv';

dotenv.config();

const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '';

let aiClient: GoogleGenerativeAI | null = null;
if (apiKey) {
  try {
    aiClient = new GoogleGenerativeAI(apiKey);
  } catch (err) {
    console.warn('Failed to initialize GoogleGenerativeAI client, fallback to smart mock engine:', err);
  }
}

export async function callLLM(prompt: string, systemPrompt?: string): Promise<string> {
  if (aiClient) {
    try {
      const model = aiClient.getGenerativeModel({
        model: 'gemini-1.5-flash',
        systemInstruction: systemPrompt
      });
      const response = await model.generateContent(prompt);
      const text = response.response.text();
      if (text) {
        return text.trim();
      }
    } catch (error) {
      console.warn('Gemini API call failed, falling back to mock response generator:', error);
    }
  }

  // Fallback smart mock generator if API key is absent or call fails
  return generateMockLLMResponse(prompt, systemPrompt);
}

function generateMockLLMResponse(prompt: string, systemPrompt?: string): string {
  const isEvaluation = prompt.includes('EVALUATE_TURN') || prompt.includes('understanding_score');
  const isFinalFeedback = prompt.includes('FINAL_FEEDBACK') || prompt.includes('technical_rubric');

  if (isEvaluation) {
    return JSON.stringify({
      understanding_score: 8,
      feedback_hint: "Demonstrated sound understanding of core engineering principles and trade-offs.",
      followup_suggestion: "Focus on edge case failure modes and memory/latency overhead."
    });
  }

  if (isFinalFeedback) {
    return JSON.stringify({
      overall_score: 86,
      technical_rubric: {
        concept_mastery: 88,
        engineering_rationale: 85,
        system_architecture: 84,
        communication_clarity: 87
      },
      strengths: [
        "Strong understanding of core vector indexing and RAG pipeline trade-offs",
        "Clear articulation of system boundary constraints and protocol specifications",
        "Methodical approach to debugging state and tool invocation failures"
      ],
      areas_for_improvement: [
        "Further practice explaining edge-case error recovery in asynchronous multi-agent setups",
        "Deeper analysis of token cost trade-offs during persistent context caching"
      ],
      actionable_recommendations: [
        "Revisit Day 16 mission on supervisor state reduction and concurrency locks",
        "Review Model Context Protocol specification regarding SSE fallback mechanisms",
        "Build a sample benchmark measuring vLLM batching efficiency under high concurrent QPS"
      ]
    });
  }

  // Default question mock generator
  return "That is a solid point. Looking at your learning journey, how did you handle edge cases and performance trade-offs in your mission implementation?";
}
