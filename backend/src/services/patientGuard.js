const prisma = require('../db');
const { canAccessPatient } = require('./accessService');
const tenant = require('../tenant');

/**
 * Resolve o paciente que a requisição pode acessar em rotas usadas tanto pelo
 * portal do paciente quanto pela equipe (objetivos, tarefas).
 *
 * - Paciente logado: só o próprio cadastro ('me' ou o próprio ID).
 * - Equipe: precisa ser psicólogo (ou dono) com acesso ao paciente na clínica.
 *
 * Retorna o patientId liberado ou null.
 */
async function resolveAllowedPatientId(req, patientId, capability = 'patient:read') {
  if (!patientId) return null;
  if (req.patientUser) {
    const own = req.patientUser.patientId;
    return own && (patientId === 'me' || patientId === own) ? own : null;
  }
  if (!req.access || patientId === 'me') return null;
  if (!tenant.canSeeClinicalData(req.access)) return null;
  const patient = await canAccessPatient(req.access, patientId, capability);
  return patient ? patient.id : null;
}

/** Criar, editar e excluir: só quem cuida do paciente. Supervisor lê; paciente só marca a tarefa como feita. */
async function resolveManagedPatientId(req, patientId) {
  return req.patientUser ? null : resolveAllowedPatientId(req, patientId, 'patient:manage');
}

/**
 * Middleware: paciente segue com `req.patientUser`; demais usuários passam pelo
 * `loadAccess` normal (organização, vínculo e papel).
 */
function loadAccessOrPatient(loadAccess) {
  return async (req, res, next) => {
    try {
      const user = await prisma.user.findUnique({
        where: { id: req.userId },
        select: { id: true, role: true, status: true, patientId: true },
      });
      if (!user) return res.status(404).json({ error: 'Usuário não encontrado' });
      if (user.status !== 'active') return res.status(403).json({ error: 'Conta desativada' });
      if (user.role === 'patient') {
        req.patientUser = user;
        return next();
      }
      return loadAccess(req, res, next);
    } catch (err) {
      return res.status(500).json({ error: 'Erro de autorização', details: err.message });
    }
  };
}

module.exports = { loadAccessOrPatient, resolveAllowedPatientId, resolveManagedPatientId };
