const express = require('express');

const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireCapability } = require('../middleware/access');

const { checkOpenAiKey, clinicKeyWhere, encryptKey, maskKey, sendAiError } = require('../services/aiService');
const { logAudit } = require('../services/auditService');

const router = express.Router();
const prisma = require('../db');

// PUBLIC: GET /api/org-settings/portal/:slug - get org branding by portal slug (no auth)
router.get('/portal/:slug', async (req, res) => {
  try {
    const org = await prisma.organization.findFirst({
      where: { portalSlug: req.params.slug, status: 'active' },
      select: { id: true, name: true, portalSlug: true, logo: true }
    });

    if (!org) {
      return res.status(404).json({ error: 'Clínica não encontrada' });
    }

    const settings = await prisma.organizationSetting.findUnique({
      where: { organizationId: org.id }
    });

    res.json({
      organizationId: org.id,
      businessName: settings?.businessName || org.name,
      logo: settings?.logo || org.logo,
      primaryColor: settings?.primaryColor,
      secondaryColor: settings?.secondaryColor,
      accentColor: settings?.accentColor,
      timezone: settings?.timezone || 'America/Sao_Paulo',
      portalSlug: org.portalSlug,
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar clínica', details: err.message });
  }
});

router.use(authMiddleware);

// Chave da OpenAI da clínica. Só o dono mexe, e a chave nunca volta inteira.
const ownerOnly = [loadAccess, requireCapability('clinic:manage'), (req, res, next) => (
  req.access.organizationId ? next() : res.status(400).json({ error: 'Usuário sem clínica' }))];

// GET /api/org-settings/ai-key
router.get('/ai-key', ownerOnly, async (req, res) => {
  try {
    const key = await prisma.aiProviderKey.findFirst({ where: clinicKeyWhere(req.access.organizationId), orderBy: { createdAt: 'desc' } });
    const preview = key && maskKey(key.apiKey);
    const platform = await prisma.aiProviderKey.count({ where: { isGlobal: true } });
    res.json({ configured: Boolean(preview), preview: preview || null, needsReentry: Boolean(key) && !preview, savedAt: key?.createdAt || null, platformAvailable: platform > 0 });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar a chave da clínica' });
  }
});

// PUT /api/org-settings/ai-key - confere na OpenAI e troca a anterior
router.put('/ai-key', ownerOnly, async (req, res) => {
  try {
    const { organizationId } = req.access;
    const apiKey = String(req.body?.apiKey || '').trim();
    if (!/^sk-[\w-]{16,300}$/.test(apiKey)) return res.status(400).json({ error: 'A chave da OpenAI começa com "sk-". Copie ela inteira, sem espaços.' });
    await checkOpenAiKey(apiKey);
    await prisma.$transaction(async (tx) => {
      await tx.aiProviderKey.deleteMany({ where: clinicKeyWhere(organizationId) });
      await tx.aiProviderKey.create({ data: { provider: 'openai', apiKey: encryptKey(apiKey), organizationId, isGlobal: false, userId: null } });
    });
    await logAudit(req, 'clinic.ai_key_saved', 'Organization', organizationId);
    res.json({ success: true });
  } catch (err) {
    sendAiError(res, err, 'Erro ao salvar a chave');
  }
});

// DELETE /api/org-settings/ai-key
router.delete('/ai-key', ownerOnly, async (req, res) => {
  try {
    await prisma.aiProviderKey.deleteMany({ where: clinicKeyWhere(req.access.organizationId) });
    await logAudit(req, 'clinic.ai_key_removed', 'Organization', req.access.organizationId);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao remover a chave' });
  }
});

// GET /api/org-settings - get organization settings (white-label)
router.get('/', async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { organizationId: true, role: true }
    });

    if (!user?.organizationId) {
      return res.json(null);
    }

    let settings = await prisma.organizationSetting.findUnique({
      where: { organizationId: user.organizationId }
    });

    if (!settings) {
      const org = await prisma.organization.findUnique({ where: { id: user.organizationId } });
      settings = await prisma.organizationSetting.create({
        data: {
          organizationId: user.organizationId,
          businessName: org?.name || ''
        }
      });
    }

    // Include portalSlug from organization
    const org = await prisma.organization.findUnique({
      where: { id: user.organizationId },
      select: { portalSlug: true }
    });

    res.json({ ...settings, portalSlug: org?.portalSlug });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar configurações', details: err.message });
  }
});

// PUT /api/org-settings - update organization settings
router.put('/', loadAccess, requireCapability('clinic:manage'), async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { organizationId: true, role: true }
    });

    if (!user?.organizationId) {
      return res.status(400).json({ error: 'Usuário sem organização' });
    }

    const {
      logo, primaryColor, secondaryColor, accentColor,
      businessName, businessPhone, businessEmail, businessAddress,
      allowPatientBooking, requireBookingApproval, portalSlug,
      scheduleStartHour, scheduleEndHour,
      patientBookingStartHour, patientBookingEndHour,
      sessionDuration, bookingWeekdays, timezone
    } = req.body;

    const data = {};
    if (logo !== undefined) data.logo = logo;
    if (primaryColor !== undefined) data.primaryColor = primaryColor;
    if (secondaryColor !== undefined) data.secondaryColor = secondaryColor;
    if (accentColor !== undefined) data.accentColor = accentColor;
    if (businessName !== undefined) data.businessName = businessName;
    if (businessPhone !== undefined) data.businessPhone = businessPhone;
    if (businessEmail !== undefined) data.businessEmail = businessEmail;
    if (businessAddress !== undefined) data.businessAddress = businessAddress;
    if (allowPatientBooking !== undefined) data.allowPatientBooking = allowPatientBooking;
    if (requireBookingApproval !== undefined) data.requireBookingApproval = requireBookingApproval;
    if (scheduleStartHour !== undefined) data.scheduleStartHour = Number(scheduleStartHour);
    if (scheduleEndHour !== undefined) data.scheduleEndHour = Number(scheduleEndHour);
    if (patientBookingStartHour !== undefined) data.patientBookingStartHour = Number(patientBookingStartHour);
    if (patientBookingEndHour !== undefined) data.patientBookingEndHour = Number(patientBookingEndHour);
    if (sessionDuration !== undefined) data.sessionDuration = Number(sessionDuration);
    if (bookingWeekdays !== undefined) data.bookingWeekdays = bookingWeekdays;
    if (timezone !== undefined) data.timezone = timezone;

    // Handle portal slug - save to organization table
    if (portalSlug !== undefined) {
      // Validate slug uniqueness
      if (portalSlug) {
        const existing = await prisma.organization.findFirst({
          where: { portalSlug, id: { not: user.organizationId } }
        });
        if (existing) {
          return res.status(400).json({ error: 'Este slug já está em uso. Escolha outro.' });
        }
        await prisma.organization.update({
          where: { id: user.organizationId },
          data: { portalSlug }
        });
      } else {
        await prisma.organization.update({
          where: { id: user.organizationId },
          data: { portalSlug: null }
        });
      }
    }

    const settings = await prisma.organizationSetting.upsert({
      where: { organizationId: user.organizationId },
      create: { organizationId: user.organizationId, ...data },
      update: data
    });

    // Include portalSlug in response
    const org = await prisma.organization.findUnique({
      where: { id: user.organizationId },
      select: { portalSlug: true }
    });
    
    res.json({ ...settings, portalSlug: org?.portalSlug });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao salvar configurações', details: err.message });
  }
});

module.exports = router;
