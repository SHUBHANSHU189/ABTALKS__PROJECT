import express, { Request, Response } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import {
  loadDatasets,
  startInterviewSession,
  processTurnAnswer,
  generateFinalFeedback,
  getSession
} from './engine.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

// Serve PROMPTS.md file directly over HTTP
app.get('/PROMPTS.md', (req: Request, res: Response) => {
  try {
    const filePath = path.join(process.cwd(), 'PROMPTS.md');
    const content = fs.readFileSync(filePath, 'utf-8');
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.send(content);
  } catch (err: any) {
    res.status(500).send('Error loading PROMPTS.md: ' + err.message);
  }
});

app.get('/api/prompts', (req: Request, res: Response) => {
  try {
    const filePath = path.join(process.cwd(), 'PROMPTS.md');
    const content = fs.readFileSync(filePath, 'utf-8');
    res.json({ filename: 'PROMPTS.md', content });
  } catch (err: any) {
    res.status(500).json({ error: 'Error loading PROMPTS.md: ' + err.message });
  }
});

// 1. Healthcheck Endpoint
app.get('/api/health', (req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'AI Technical Interview Agent',
    timestamp: new Date().toISOString()
  });
});

// 2. Get Curriculum Endpoint
app.get('/api/curriculum', (req: Request, res: Response) => {
  try {
    const { curriculum } = loadDatasets();
    res.json({ count: curriculum.length, curriculum });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// 3. Get Candidate Profiles Endpoint
app.get('/api/candidates', (req: Request, res: Response) => {
  try {
    const { candidates } = loadDatasets();
    res.json({ count: candidates.length, candidates });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// 4. Required Endpoint 1: POST /api/interview/start
app.post('/api/interview/start', async (req: Request, res: Response) => {
  try {
    const { candidate_id, min_questions = 8, min_days = 4 } = req.body;

    if (!candidate_id) {
      return res.status(400).json({ error: 'candidate_id is required' });
    }

    const { session, firstQuestion } = await startInterviewSession(
      candidate_id,
      min_questions,
      min_days
    );

    res.json({
      session_id: session.session_id,
      candidate_name: session.candidate.name,
      candidate_target_role: session.candidate.target_role,
      total_questions_planned: session.max_questions,
      target_days: session.target_days,
      first_question: firstQuestion
    });
  } catch (error: any) {
    console.error('Error starting interview:', error);
    res.status(500).json({ error: error.message || 'Internal Server Error' });
  }
});

// 5. Required Endpoint 2: POST /api/interview/message
app.post('/api/interview/message', async (req: Request, res: Response) => {
  try {
    const { session_id, user_message } = req.body;

    if (!session_id || user_message === undefined) {
      return res.status(400).json({ error: 'session_id and user_message are required' });
    }

    const result = await processTurnAnswer(session_id, user_message);

    res.json({
      session_id,
      turn_count: result.session.turns.length,
      is_interview_complete: result.is_complete,
      evaluation: result.evaluation,
      next_question: result.nextQuestion,
      covered_days: result.session.covered_days
    });
  } catch (error: any) {
    console.error('Error processing turn message:', error);
    res.status(500).json({ error: error.message || 'Internal Server Error' });
  }
});

// 6. Required Endpoint 3: POST /api/interview/feedback
app.post('/api/interview/feedback', async (req: Request, res: Response) => {
  try {
    const { session_id } = req.body;

    if (!session_id) {
      return res.status(400).json({ error: 'session_id is required' });
    }

    const feedbackReport = await generateFinalFeedback(session_id);
    res.json(feedbackReport);
  } catch (error: any) {
    console.error('Error generating feedback:', error);
    res.status(500).json({ error: error.message || 'Internal Server Error' });
  }
});

// 7. Session Status Endpoint
app.get('/api/interview/session/:id', (req: Request, res: Response) => {
  const session = getSession(req.params.id);
  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }
  res.json(session);
});

app.listen(PORT, () => {
  console.log(`====================================================`);
  console.log(`🚀 AI Interview Agent Backend Server listening on http://localhost:${PORT}`);
  console.log(`Endpoints exposed:`);
  console.log(`  - POST /api/interview/start`);
  console.log(`  - POST /api/interview/message`);
  console.log(`  - POST /api/interview/feedback`);
  console.log(`====================================================`);
});
