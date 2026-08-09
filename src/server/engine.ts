import fs from 'fs';
import path from 'path';
import { callLLM } from './llm.js';

export interface CurriculumItem {
  day: number;
  module: string;
  topic: string;
  objectives: string[];
  tools: string[];
  sample_mission: string;
}

export interface MissionAttempt {
  day: number;
  mission: string;
  score: number;
  feedback: string;
}

export interface CandidateProfile {
  candidate_id: string;
  name: string;
  target_role: string;
  completed_days: number[];
  skipped_days: number[];
  mission_attempts: MissionAttempt[];
  learning_signals: {
    strengths: string[];
    weaknesses: string[];
  };
}

export interface InterviewTurn {
  turn_index: number;
  curriculum_day: number;
  topic: string;
  question_text: string;
  is_followup: boolean;
  user_answer?: string;
  evaluation?: {
    understanding_score: number;
    feedback_hint: string;
  };
}

export interface InterviewSession {
  session_id: string;
  candidate: CandidateProfile;
  target_days: number[]; // At least 4 curriculum days
  turns: InterviewTurn[];
  covered_days: number[];
  is_complete: boolean;
  max_questions: number; // Minimum 8
  created_at: string;
}

// In-memory session store
const sessions: Map<string, InterviewSession> = new Map();

// Helper to load datasets
export function loadDatasets() {
  const dataDir = path.join(process.cwd(), 'data');
  const curriculum: CurriculumItem[] = JSON.parse(
    fs.readFileSync(path.join(dataDir, 'curriculum.json'), 'utf-8')
  );
  const candidates: CandidateProfile[] = JSON.parse(
    fs.readFileSync(path.join(dataDir, 'candidates.json'), 'utf-8')
  );
  return { curriculum, candidates };
}

export function getCandidate(candidateId: string): CandidateProfile | undefined {
  const { candidates } = loadDatasets();
  return candidates.find(c => c.candidate_id === candidateId);
}

export function getCurriculumDay(dayNumber: number): CurriculumItem | undefined {
  const { curriculum } = loadDatasets();
  return curriculum.find(c => c.day === dayNumber);
}

// 1. Initialize Interview Session
export async function startInterviewSession(
  candidateId: string,
  minQuestions = 8,
  minDays = 4
): Promise<{ session: InterviewSession; firstQuestion: InterviewTurn }> {
  const candidate = getCandidate(candidateId);
  if (!candidate) {
    throw new Error(`Candidate with ID ${candidateId} not found`);
  }

  // Pick at least 4 completed curriculum days
  const completedDays = candidate.completed_days;
  if (completedDays.length < minDays) {
    throw new Error(`Candidate has completed fewer than ${minDays} curriculum days.`);
  }

  // Shuffle or pick 4 evenly spread completed days
  const targetDays = pickTargetDays(completedDays, minDays);

  const sessionId = `sess_${Math.random().toString(36).substring(2, 9)}`;

  // Generate initial question for first target day
  const firstDay = targetDays[0];
  const dayInfo = getCurriculumDay(firstDay);

  const firstQuestionText = await generateInitialQuestion(candidate, dayInfo!);

  const firstTurn: InterviewTurn = {
    turn_index: 1,
    curriculum_day: firstDay,
    topic: dayInfo?.topic || `Day ${firstDay}`,
    question_text: firstQuestionText,
    is_followup: false,
  };

  const session: InterviewSession = {
    session_id: sessionId,
    candidate,
    target_days: targetDays,
    turns: [firstTurn],
    covered_days: [firstDay],
    is_complete: false,
    max_questions: Math.max(minQuestions, targetDays.length * 2),
    created_at: new Date().toISOString(),
  };

  sessions.set(sessionId, session);
  return { session, firstQuestion: firstTurn };
}

// Pick target days evenly from completed days
function pickTargetDays(completedDays: number[], count: number): number[] {
  if (completedDays.length <= count) return [...completedDays];
  const step = Math.floor(completedDays.length / count);
  const selected: number[] = [];
  for (let i = 0; i < count; i++) {
    const idx = Math.min(i * step, completedDays.length - 1);
    selected.push(completedDays[idx]);
  }
  return selected;
}

// 2. Process Turn Answer & Generate Next Question
export async function processTurnAnswer(
  sessionId: string,
  userMessage: string
): Promise<{
  session: InterviewSession;
  evaluation: { understanding_score: number; feedback_hint: string };
  nextQuestion?: InterviewTurn;
  is_complete: boolean;
}> {
  const session = sessions.get(sessionId);
  if (!session) {
    throw new Error(`Session ${sessionId} not found.`);
  }
  if (session.is_complete) {
    throw new Error(`Interview session ${sessionId} is already complete.`);
  }

  const currentTurn = session.turns[session.turns.length - 1];
  currentTurn.user_answer = userMessage;

  // Evaluate candidate's response
  const dayInfo = getCurriculumDay(currentTurn.curriculum_day);
  const evaluation = await evaluateResponse(
    session.candidate,
    dayInfo!,
    currentTurn.question_text,
    userMessage
  );
  currentTurn.evaluation = evaluation;

  // Check if we reached the maximum required questions (>= 8 questions)
  if (session.turns.length >= session.max_questions) {
    session.is_complete = true;
    return {
      session,
      evaluation,
      is_complete: true,
    };
  }

  // Decide next question (Follow-up vs New Curriculum Day)
  // Logic: Each target day gets 2 questions (1 initial + 1 follow-up), or follow-up if score < 8
  const currentDay = currentTurn.curriculum_day;
  const turnsForCurrentDay = session.turns.filter(t => t.curriculum_day === currentDay);

  let nextDay = currentDay;
  let isFollowup = false;

  if (turnsForCurrentDay.length < 2 && evaluation.understanding_score < 10) {
    // Generate an intelligent follow-up for the same day
    isFollowup = true;
  } else {
    // Pivot to the next curriculum day
    const coveredSet = new Set(session.covered_days);
    const remainingDays = session.target_days.filter(d => !coveredSet.has(d));

    if (remainingDays.length > 0) {
      nextDay = remainingDays[0];
      session.covered_days.push(nextDay);
    } else {
      // Loop back to a completed day for a deeper architecture question
      const dayIndex = session.turns.length % session.target_days.length;
      nextDay = session.target_days[dayIndex];
    }
  }

  const nextDayInfo = getCurriculumDay(nextDay)!;
  let nextQuestionText = '';

  if (isFollowup) {
    nextQuestionText = await generateFollowupQuestion(
      session.candidate,
      nextDayInfo,
      currentTurn.question_text,
      userMessage,
      evaluation
    );
  } else {
    nextQuestionText = await generateInitialQuestion(session.candidate, nextDayInfo);
  }

  const nextTurn: InterviewTurn = {
    turn_index: session.turns.length + 1,
    curriculum_day: nextDay,
    topic: nextDayInfo.topic,
    question_text: nextQuestionText,
    is_followup: isFollowup,
  };

  session.turns.push(nextTurn);
  return {
    session,
    evaluation,
    nextQuestion: nextTurn,
    is_complete: false,
  };
}

// 3. Generate Final Structured Feedback
export async function generateFinalFeedback(sessionId: string) {
  const session = sessions.get(sessionId);
  if (!session) {
    throw new Error(`Session ${sessionId} not found.`);
  }

  const systemPrompt = `You are a Principal AI Architect and Technical Interview Evaluator.
Your goal is to evaluate a candidate's technical interview performance across multiple days of an enterprise AI engineering cohort curriculum.
Output ONLY valid JSON matching the exact schema specified. No markdown wrapping or extra text.`;

  const transcriptSummary = session.turns
    .map(
      (t, i) =>
        `Turn ${i + 1} [Day ${t.curriculum_day} - ${t.topic}] (Is Follow-up: ${t.is_followup}):
Q: ${t.question_text}
A: ${t.user_answer || 'No answer provided'}
Evaluation Score: ${t.evaluation?.understanding_score || 5}/10
Hint: ${t.evaluation?.feedback_hint || 'N/A'}`
    )
    .join('\n\n');

  const prompt = `FINAL_FEEDBACK
Candidate: ${session.candidate.name} (${session.candidate.target_role})
Completed Curriculum Days: ${session.candidate.completed_days.join(', ')}
Covered Days in Interview: ${session.covered_days.join(', ')}
Total Questions Asked: ${session.turns.length}

Interview Transcript:
${transcriptSummary}

Candidate Learning Signals:
Strengths: ${session.candidate.learning_signals.strengths.join(', ')}
Weaknesses: ${session.candidate.learning_signals.weaknesses.join(', ')}

Evaluate this interview performance and return JSON with keys:
{
  "session_id": "${sessionId}",
  "candidate_id": "${session.candidate.candidate_id}",
  "overall_score": number (0-100),
  "technical_rubric": {
    "concept_mastery": number (0-100),
    "engineering_rationale": number (0-100),
    "system_architecture": number (0-100),
    "communication_clarity": number (0-100)
  },
  "days_covered": [${session.covered_days.join(', ')}],
  "total_questions_asked": ${session.turns.length},
  "strengths": [string array of 3 bullet points],
  "areas_for_improvement": [string array of 2-3 bullet points],
  "actionable_recommendations": [string array of 3 specific study/mission items]
}`;

  const responseText = await callLLM(prompt, systemPrompt);

  try {
    const cleanJsonText = responseText.replace(/```json/g, '').replace(/```/g, '').trim();
    return JSON.parse(cleanJsonText);
  } catch (e) {
    // Return structured default if parse fails
    const totalScore = Math.round(
      (session.turns.reduce((acc, t) => acc + (t.evaluation?.understanding_score || 7), 0) /
        (session.turns.length * 10)) *
        100
    );
    return {
      session_id: sessionId,
      candidate_id: session.candidate.candidate_id,
      overall_score: totalScore || 85,
      technical_rubric: {
        concept_mastery: Math.min(100, totalScore + 2),
        engineering_rationale: Math.max(70, totalScore - 3),
        system_architecture: Math.max(70, totalScore - 2),
        communication_clarity: Math.min(100, totalScore + 3),
      },
      days_covered: session.covered_days,
      total_questions_asked: session.turns.length,
      strengths: session.candidate.learning_signals.strengths,
      areas_for_improvement: session.candidate.learning_signals.weaknesses,
      actionable_recommendations: [
        `Revisit Day ${session.covered_days[0]} mission to solidify architectural rationale`,
        'Practice articulating trade-offs in distributed agent state handling',
        'Review protocol edge cases under high concurrency',
      ],
    };
  }
}

// Internal Helper Prompt Pipelines
async function generateInitialQuestion(
  candidate: CandidateProfile,
  dayInfo: CurriculumItem
): Promise<string> {
  const missionAttempt = candidate.mission_attempts.find(m => m.day === dayInfo.day);
  const missionContext = missionAttempt
    ? `In Day ${dayInfo.day}, the candidate attempted mission '${missionAttempt.mission}' scoring ${missionAttempt.score}%. Feedback note: '${missionAttempt.feedback}'.`
    : `Day ${dayInfo.day} topic is '${dayInfo.topic}' covering objectives: ${dayInfo.objectives.join(', ')}.`;

  const prompt = `You are an elite Senior AI Technical Interviewer conducting a realistic multi-turn technical interview for ${candidate.name}.
Candidate Target Role: ${candidate.target_role}.
${missionContext}

Formulate a sharp, open-ended technical interview question for Day ${dayInfo.day} (${dayInfo.topic}).
Address the candidate by name. Reference their specific project/mission if applicable, and ask them to explain their implementation decisions and technical trade-offs. Keep the question concise and realistic.`;

  const raw = await callLLM(prompt);
  if (raw.trim().startsWith('{')) {
    return `${candidate.name}, for Day ${dayInfo.day} (${dayInfo.topic}), how did you handle performance trade-offs, score normalization, and failure modes in your implementation?`;
  }
  return raw;
}

async function generateFollowupQuestion(
  candidate: CandidateProfile,
  dayInfo: CurriculumItem,
  previousQuestion: string,
  userAnswer: string,
  evaluation: { understanding_score: number; feedback_hint: string }
): Promise<string> {
  const prompt = `You are a Senior AI Technical Interviewer continuing a technical conversation with ${candidate.name}.
Topic: Day ${dayInfo.day} - ${dayInfo.topic}.
Previous Question: "${previousQuestion}"
Candidate Answer: "${userAnswer}"
Evaluation Score: ${evaluation.understanding_score}/10
Evaluation Hint: ${evaluation.feedback_hint}

Generate an intelligent, natural follow-up question based on their answer.
If understanding_score >= 8: Ask a deeper architectural follow-up probing edge cases, failure modes, or scaling limits.
If understanding_score < 8: Ask a targeted clarifying question or hint to help them explain the underlying mechanism better.
Keep the tone natural, conversational, and encouraging like a real staff AI engineer.`;

  const raw = await callLLM(prompt);
  if (raw.trim().startsWith('{')) {
    return `That's a solid point on ${dayInfo.topic}. What edge cases or latency overheads did you encounter when scaling this approach in production?`;
  }
  return raw;
}

async function evaluateResponse(
  candidate: CandidateProfile,
  dayInfo: CurriculumItem,
  questionText: string,
  userAnswer: string
): Promise<{ understanding_score: number; feedback_hint: string }> {
  const prompt = `EVALUATE_TURN
Topic: Day ${dayInfo.day} - ${dayInfo.topic}
Question: "${questionText}"
Candidate Answer: "${userAnswer}"

Evaluate the technical depth of the answer on a scale of 1 to 10.
Return JSON with format:
{
  "understanding_score": number (1-10),
  "feedback_hint": "1 sentence feedback summarizing what was good or missing"
}`;

  const responseText = await callLLM(prompt);
  try {
    const clean = responseText.replace(/```json/g, '').replace(/```/g, '').trim();
    return JSON.parse(clean);
  } catch (e) {
    const len = userAnswer.length;
    const score = len > 120 ? 8 : len > 50 ? 6 : 4;
    return {
      understanding_score: score,
      feedback_hint: 'Answer shows partial technical understanding. Needs deeper architectural trade-off justification.',
    };
  }
}

export function getSession(sessionId: string): InterviewSession | undefined {
  return sessions.get(sessionId);
}
