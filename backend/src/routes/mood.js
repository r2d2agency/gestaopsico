const express = require('express');

const { authMiddleware } = require('../middleware/auth');

const { loadAccess } = require('../middleware/access');
const { resolveAllowedPatientId } = require('../services/patientGuard');
const { callAi, requireAiKey, sendAiError } = require('../services/aiService');

const router = express.Router();
const prisma = require('../db');

router.use(authMiddleware);

// POST /api/mood - create mood entry (patient portal) - multiple per day allowed
router.post('/', async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.userId } });
    if (!user?.patientId) return res.status(403).json({ error: 'Apenas pacientes podem registrar humor' });

    const { mood, emotions, notes, energyLevel, sleepQuality, anxietyLevel } = req.body;
    if (!mood || mood < 1 || mood > 5) return res.status(400).json({ error: 'Humor deve ser entre 1 e 5' });

    // Always create a new entry with current timestamp
    const now = new Date();

    const entry = await prisma.moodEntry.create({
      data: {
        patientId: user.patientId,
        mood,
        emotions: emotions || [],
        notes,
        energyLevel,
        sleepQuality,
        anxietyLevel,
        date: now
      }
    });

    res.status(201).json(entry);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao registrar humor', details: err.message });
  }
});

// GET /api/mood/my - patient's own mood history
router.get('/my', async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.userId } });
    if (!user?.patientId) return res.status(403).json({ error: 'Acesso negado' });

    const { days = 30 } = req.query;
    const since = new Date();
    since.setDate(since.getDate() - Number(days));

    const entries = await prisma.moodEntry.findMany({
      where: { patientId: user.patientId, date: { gte: since } },
      orderBy: { date: 'desc' }
    });

    res.json(entries);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar humor' });
  }
});

// GET /api/mood/patient/:patientId - professional view
router.get('/patient/:patientId', loadAccess, async (req, res) => {
  try {
    // Psicólogo do paciente, supervisor e dono; secretária e financeiro não.
    if (!(await resolveAllowedPatientId(req, req.params.patientId))) return res.status(404).json({ error: 'Paciente não encontrado' });

    const { days = 90 } = req.query;
    const since = new Date();
    since.setDate(since.getDate() - Number(days));

    const entries = await prisma.moodEntry.findMany({
      where: { patientId: req.params.patientId, date: { gte: since } },
      orderBy: { date: 'asc' }
    });

    // Calculate averages
    const avgMood = entries.length ? entries.reduce((s, e) => s + e.mood, 0) / entries.length : 0;
    const emotionFrequency = {};
    entries.forEach(e => {
      (e.emotions || []).forEach(em => {
        emotionFrequency[em] = (emotionFrequency[em] || 0) + 1;
      });
    });

    res.json({
      entries,
      stats: {
        totalEntries: entries.length,
        avgMood: Math.round(avgMood * 10) / 10,
        emotionFrequency,
        streak: calculateStreak(entries)
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar humor do paciente' });
  }
});

// POST /api/mood/patient/:patientId/ai-analysis - AI mood analysis for professional
router.post('/patient/:patientId/ai-analysis', loadAccess, async (req, res) => {
  try {
    const allowedId = await resolveAllowedPatientId(req, req.params.patientId);
    const patient = allowedId && await prisma.patient.findUnique({ where: { id: allowedId }, select: { name: true } });
    if (!patient) return res.status(404).json({ error: 'Paciente não encontrado' });

    const entries = await prisma.moodEntry.findMany({
      where: { patientId: req.params.patientId },
      orderBy: { date: 'asc' }
    });

    if (entries.length < 3) {
      return res.status(400).json({ error: 'São necessários pelo menos 3 registros de humor para análise' });
    }

    const aiKey = await requireAiKey(req.userId);

    const moodLabels = ['Muito mal', 'Mal', 'Neutro', 'Bem', 'Muito bem'];
    const summary = entries.map(e => {
      const d = new Date(e.date).toLocaleDateString('pt-BR');
      const emotions = (e.emotions || []).join(', ');
      return `${d}: Humor ${e.mood}/5 (${moodLabels[e.mood - 1]})${emotions ? `, Emoções: ${emotions}` : ''}${e.notes ? `, Notas: ${e.notes}` : ''}${e.energyLevel ? `, Energia: ${e.energyLevel}/5` : ''}${e.sleepQuality ? `, Sono: ${e.sleepQuality}/5` : ''}${e.anxietyLevel ? `, Ansiedade: ${e.anxietyLevel}/5` : ''}`;
    }).join('\n');

    const messages = [
      {
        role: 'system',
        content: `Você é um assistente clínico para psicólogos. Analise os registros de humor do paciente "${patient.name}" e forneça insights clínicos. IMPORTANTE: Isso é apenas apoio — não gere diagnósticos. Responda em português do Brasil em formato estruturado com as seguintes seções:
1. **Padrão Geral**: Tendência geral do humor ao longo do período
2. **Emoções Predominantes**: Quais emoções aparecem com mais frequência e padrões
3. **Correlações**: Relação entre humor, energia, sono e ansiedade
4. **Períodos Críticos**: Momentos de queda ou pico significativos
5. **Pontos de Atenção**: Aspectos que merecem atenção clínica
6. **Sugestões para Sessão**: Temas que podem ser explorados nas próximas sessões`
      },
      {
        role: 'user',
        content: `Analise os ${entries.length} registros de humor do paciente "${patient.name}" coletados ao longo de ${Math.ceil((new Date(entries[entries.length-1].date) - new Date(entries[0].date)) / (1000*60*60*24))} dias:\n\n${summary}`
      }
    ];

    const result = await callAi(aiKey, messages);

    res.json({
      success: true,
      analysis: result,
      totalEntries: entries.length,
      period: {
        from: entries[0].date,
        to: entries[entries.length - 1].date
      },
      disclaimer: 'Esta análise é gerada por IA como apoio clínico. Não constitui diagnóstico. O psicólogo deve revisar e interpretar os dados.'
    });
  } catch (err) {
    sendAiError(res, err, 'Erro ao gerar análise de humor');
  }
});

function calculateStreak(entries) {
  if (!entries.length) return 0;
  let streak = 1;
  const sorted = [...entries].sort((a, b) => new Date(b.date) - new Date(a.date));
  for (let i = 1; i < sorted.length; i++) {
    const diff = (new Date(sorted[i - 1].date) - new Date(sorted[i].date)) / (1000 * 60 * 60 * 24);
    if (diff <= 1.5) streak++;
    else break;
  }
  return streak;
}

module.exports = router;
