require('dotenv').config();
const express = require('express');
const cors = require('cors');


const authRoutes = require('./routes/auth');
const patientsRoutes = require('./routes/patients');
const appointmentsRoutes = require('./routes/appointments');
const couplesRoutes = require('./routes/couples');
const recordsRoutes = require('./routes/records');
const financialRoutes = require('./routes/financial');
const dashboardRoutes = require('./routes/dashboard');
const adminRoutes = require('./routes/admin');
const aiRoutes = require('./routes/aiAgents');
const setupRoutes = require('./routes/setup');
const plansRoutes = require('./routes/plans');
const settingsRoutes = require('./routes/settings');
const gleegoRoutes = require('./routes/gleego');
const gleegoApiRoutes = require('./routes/gleegoApi');
const whatsMessagesRoutes = require('./routes/whatsMessages');
const accountsRoutes = require('./routes/accounts');
const moodRoutes = require('./routes/mood');
const testsRoutes = require('./routes/tests');
const orgSettingsRoutes = require('./routes/orgSettings');
const patientPortalRoutes = require('./routes/patientPortal');
const invoicesRoutes = require('./routes/invoices');
const teamRoutes = require('./routes/team');
const messagesRoutes = require('./routes/messages');
const importRoutes = require('./routes/import');
const telehealthRoutes = require('./routes/telehealth');
const goalsRoutes = require('./routes/goals');
const tasksRoutes = require('./routes/tasks');
const resourcesRoutes = require('./routes/resources');
const eventsRoutes = require('./routes/events');
const notificationsRoutes = require('./routes/notifications');
const clinicRoutes = require('./routes/clinic');
const payoutsRoutes = require('./routes/payouts');
const auditRoutes = require('./routes/audit');
const reportsRoutes = require('./routes/reports');

const { generateMonthlyCharges } = require('./services/billingService');
const prisma = require('./db');
const app = express();
const PORT = process.env.PORT || 3001;

console.log('=== BACKEND STARTUP DEBUG ===');
console.log('Time:', new Date().toISOString());
console.log('PORT:', PORT);
console.log('NODE_ENV:', process.env.NODE_ENV);
console.log('DATABASE_URL is set:', !!process.env.DATABASE_URL);
if (process.env.DATABASE_URL) {
  console.log('DATABASE_URL starts with:', process.env.DATABASE_URL.split(':')[0]);
}
console.log('==============================');

const allowedOrigins = (process.env.FRONTEND_URL || '*').split(',').map(s => s.trim());
app.use(cors({
  origin: allowedOrigins.length === 1 && allowedOrigins[0] === '*'
    ? '*'
    : (origin, cb) => {
        if (!origin || allowedOrigins.includes(origin)) cb(null, true);
        else cb(null, true); // allow all for now, tighten later
      },
  credentials: true
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Root
app.get('/', (req, res) => res.json({ message: 'Psico Gleego API online' }));

const healthHandler = (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
};

// Health checks
app.get('/health', healthHandler);
app.get('/api/health', healthHandler);

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/pacientes', patientsRoutes);
app.use('/api/consultas', appointmentsRoutes);
app.use('/api/casais', couplesRoutes);
app.use('/api/prontuarios', recordsRoutes);
app.use('/api/financeiro', financialRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/setup', setupRoutes);
app.use('/api/plans', plansRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/gleego', gleegoRoutes);
app.use('/api/mensagens-whats', whatsMessagesRoutes);
app.use('/api/integracoes/gleego/v1', gleegoApiRoutes);
app.use('/api/accounts', accountsRoutes);
app.use('/api/mood', moodRoutes);
app.use('/api/tests', testsRoutes);
app.use('/api/org-settings', orgSettingsRoutes);
app.use('/api/patient-portal', patientPortalRoutes);
app.use('/api/invoices', invoicesRoutes);
app.use('/api/team', teamRoutes);
app.use('/api/messages', messagesRoutes);
app.use('/api/import', importRoutes);
app.use('/api/telehealth', telehealthRoutes);
app.use('/api/goals', goalsRoutes);
app.use('/api/tasks', tasksRoutes);
app.use('/api/recursos', resourcesRoutes);
app.use('/api/events', eventsRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/clinic', clinicRoutes);
app.use('/api/payouts', payoutsRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/relatorios', reportsRoutes);

// Mensalidades do mês: ao iniciar e a cada hora. Repetir não duplica.
async function runMonthlyCharges() {
  try {
    const created = await generateMonthlyCharges();
    if (created) console.log(`Mensalidades geradas: ${created}`);
  } catch (err) {
    console.error('Erro ao gerar mensalidades:', err.message);
  }
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 Psico Gleego API rodando na porta ${PORT}`);
  runMonthlyCharges();
  setInterval(runMonthlyCharges, 60 * 60 * 1000).unref();
});
