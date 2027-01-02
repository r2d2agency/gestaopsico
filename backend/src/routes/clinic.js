const express = require('express');
const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireClinicMember, requireCapability } = require('../middleware/access');
const { logAudit } = require('../services/auditService');

const router = express.Router();
const prisma = require('../db');
const tenant = require('../tenant');

router.use(authMiddleware);
router.use(loadAccess);


// GET /api/clinic/status
router.get('/status', async (req, res) => {
  try {
    const organization = req.access.organizationId ? await prisma.organization.findUnique({
      where: { id: req.access.organizationId },
      select: {
        id: true,
        name: true,
        mode: true,
        status: true,
      },
    }) : null;
    res.json({
      organization,
      membership: req.access.hasActiveClinicMember ? {
        role: req.access.role,
        permissions: req.access.permissions,
        supervisorId: req.access.supervisorId,
        isSupervisor: req.access.isSupervisor === true,
        supervisedProfessionalIds: req.access.supervisedProfessionalIds,
        visibleAgendaIds: req.access.visibleAgendaIds || [],
        agendaProfessionalIds: tenant.extraAgendaIds(req.access),
      } : null,
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao carregar status da clínica', details: err.message });
  }
});

// POST /api/clinic/patient-links - compartilha um paciente da clínica
router.post('/patient-links', requireClinicMember, requireCapability('patient:manage'), async (req, res) => {
  try {
    const { patientId, professionalId, relationType = 'shared', validUntil } = req.body || {};
    if (!patientId || !professionalId) {
      return res.status(400).json({ error: 'patientId e professionalId são obrigatórios' });
    }
    if (!['owner', 'shared'].includes(relationType)) {
      return res.status(400).json({ error: 'Tipo de vínculo inválido' });
    }
    const [patient, professional] = await Promise.all([
      prisma.patient.findFirst({
        where: { id: patientId, organizationId: req.access.organizationId },
        select: { id: true },
      }),
      prisma.clinicMember.findFirst({
        where: { organizationId: req.access.organizationId, userId: professionalId, status: 'active' },
        select: { id: true },
      }),
    ]);
    if (!patient) return res.status(404).json({ error: 'Paciente clínico não encontrado' });
    if (!professional) return res.status(404).json({ error: 'Profissional sem vínculo ativo na clínica' });

    const link = await prisma.patientClinicLink.upsert({
      where: {
        organizationId_patientId_professionalId: {
          organizationId: req.access.organizationId,
          patientId,
          professionalId,
        },
      },
      create: {
        organizationId: req.access.organizationId,
        patientId,
        professionalId,
        relationType,
        isPrimary: relationType === 'owner',
        validUntil: validUntil ? new Date(validUntil) : null,
        createdBy: req.access.userId,
      },
      update: {
        relationType,
        isPrimary: relationType === 'owner',
        validUntil: validUntil ? new Date(validUntil) : null,
      },
    });
    await logAudit(req, 'clinic.patient_shared', 'Patient', patientId, { professionalId, relationType });
    res.status(201).json(link);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao compartilhar paciente', details: err.message });
  }
});

module.exports = router;
