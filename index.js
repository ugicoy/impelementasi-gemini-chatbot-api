import 'dotenv/config.js';
import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import morgan from 'morgan';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

// Required environment checks
if (!process.env.GEMINI_API_KEY) {
  console.error('Missing GEMINI_API_KEY. Set it in your .env or environment.');
  process.exit(1);
}

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

// Configurable runtime values
const PORT = process.env.PORT || 3000;
const MAX_MESSAGES = Number(process.env.MAX_MESSAGES) || 20;
const MAX_TOTAL_CHARS = Number(process.env.MAX_TOTAL_CHARS) || 10000;

// Security, logging and limits
app.use(helmet());
app.use(morgan('combined'));
app.use(express.json({ limit: '64kb' }));
app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));

const limiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: Number(process.env.RATE_LIMIT_MAX) || 30,
  standardHeaders: true,
  legacyHeaders: false,
});
app.use(limiter);

app.use(express.static(path.join(__dirname, 'public')));

const server = app.listen(PORT, () => console.log(`Server ready on http://localhost:${PORT}`));

process.on('SIGINT', () => {
  console.log('Shutting down gracefully');
  server.close(() => process.exit(0));
});

app.post('/api/chat', async (req, res) => {
  try {
    const { conversation } = req.body;

    if (!Array.isArray(conversation)) {
      return res.status(400).json({ success: false, message: 'conversation must be an array' });
    }

    if (conversation.length === 0 || conversation.length > MAX_MESSAGES) {
      return res.status(400).json({ success: false, message: `conversation must contain 1..${MAX_MESSAGES} messages` });
    }

    let totalChars = 0;
    const contents = conversation.map((msg, i) => {
      if (!msg || typeof msg.text !== 'string') {
        throw new Error(`Message at index ${i} must include a string 'text'`);
      }
      const role = typeof msg.role === 'string' ? msg.role : 'user';
      totalChars += msg.text.length;
      if (totalChars > MAX_TOTAL_CHARS) throw new Error(`Total message length exceeds ${MAX_TOTAL_CHARS} characters`);

      return { role, parts: [{ text: msg.text }] };
    });

    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents,
      config: {
        temperature: Number(process.env.GEMINI_TEMPERATURE) || 0.9,
        systemInstruction: process.env.SYSTEM_INSTRUCTION || 'Anda adalah asisten belajar bahasa inggris, tolong koreksi kata maupun kalimat yang saya kirim',
      },
    });

    // Safely extract text depending on API shape
    const text = response?.output?.[0]?.content?.[0]?.text ?? response?.text ?? '';
    if (!text) return res.status(502).json({ success: false, message: 'Empty response from AI' });

    return res.status(200).json({ success: true, result: text });
  } catch (err) {
    console.error('Error in /api/chat:', err);
    const message = err.message || 'Internal server error';
    return res.status(500).json({ success: false, message });
  }
});