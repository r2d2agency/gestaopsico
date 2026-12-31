const express = require('express');

const { authMiddleware } = require('../middleware/auth');
const { loadAccess, requireScope } = require('../middleware/access');
const { canAccessAppointment, canAccessPatient, resolveProfessionalId } = require('../services/accessService');
const tenant = require('../tenant');
const { logAudit } = require('../services/auditService');
const { notifyUsers } = require('../services/notificationService');
const {
  ensureReceivableForAppointment,
  removeReceivableForAppointment,
  sessionBillingValue,
} = require('../services/billingService');

const router = express.Router();
const prisma = require('../db');

router.use(authMiddleware);
router.use(loadAccess);

function dataRequestProfessionalId(body = {}) {
  return body.professionalId ?? body.professional_id ?? null;
}

function recordScope(req, fallback = 'private') {
  return req.body?.scope === 'clinic' || req.query?.scope === 'clinic' ? 'clinic' : fallback;
}

/**
 * Filtro da agenda: dono, secretária e financeiro veem todos os psicólogos da
 * clínica (ou um específico); psicólogo vê a própria agenda e, se for
 * supervisor, a dos supervisionados.
 */
function agendaWhere(context, requestedProfessionalId) {
  const requested = requestedProfessionalId || (tenant.isOrgWide(context, 'agenda') ? 'all' : context.userId);
  return tenant.appointmentWhere(context, requested);
}

/** Paciente e casal informados precisam ser da mesma clínica e visíveis ao usuário. */
async function validateAppointmentRefs(context, data) {
  if (data.patientId) {
    const patient = await canAccessPatient(context, data.patientId, 'patient:read');
    if (!patient) return 'Paciente não encontrado nesta clínica';
  }
  if (data.coupleId) {
    const couple = await prisma.couple.findFirst({
      where: { id: data.coupleId },
      select: { professionalId: true, professional: { select: { organizationId: true } } },
    });
    if (!couple) return 'Casal não encontrado';
    const sameOrg = context.organizationId
      ? couple.professional?.organizationId === context.organizationId
      : couple.professionalId === context.userId;
    if (!sameOrg) return 'Casal não encontrado nesta clínica';
  }
  return null;
}

function normalizeAppointmentInput(body = {}, fallbackProfessionalId) {
  const raw = Object.fromEntries(
    Object.entries(body).map(([key, value]) => [key, value === '' ? null : value])
  );

  const professionalId =
    raw.professionalId === 'all' || raw.professional_id === 'all'
      ? fallbackProfessionalId
      : raw.professionalId ?? raw.professional_id ?? fallbackProfessionalId;

  const data = {
    type: raw.type,
    date: raw.date,
    time: raw.time,
    duration: raw.duration,
    value: raw.value,
    status: raw.status,
    paymentStatus: raw.paymentStatus ?? raw.payment_status,
    mode: raw.mode,
    attended: raw.attended,
    notes: raw.notes,
    secretaryNote: raw.secretaryNote ?? raw.secretary_note,
    patientId: raw.patientId ?? raw.patient_id,
    coupleId: raw.coupleId ?? raw.couple_id,
    professionalId,
  };

  if (data.date) {
    const parsedDate = new Date(
      String(data.date).includes('T') ? String(data.date) : `${String(data.date)}T00:00:00.000Z`
    );
    if (Number.isNaN(parsedDate.getTime())) {
      throw new Error('Data inválida para a consulta');
    }
    data.date = parsedDate;
  }

  if (data.duration != null) {
    const duration = Number(data.duration);
    if (Number.isNaN(duration)) {
      throw new Error('Duração inválida');
    }
    data.duration = duration;
  }

  if (data.value != null) {
    const value = Number(data.value);
    if (Number.isNaN(value)) {
      throw new Error('Valor inválido');
    }
    data.value = value;
  }

  return Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
}

function validateAppointmentPayload(data) {
  if (!data.type) return 'Tipo da consulta é obrigatório';
  if (!data.date) return 'Data da consulta é obrigatória';
  if (!data.time) return 'Horário da consulta é obrigatório';
  if (!data.professionalId) return 'Profissional da consulta é obrigatório';
  if (data.type === 'couple' && !data.coupleId) return 'Casal é obrigatório';
  if (data.type !== 'couple' && data.type !== 'blocked' && !data.patientId) return 'Paciente é obrigatório';
  return null;
}

function isOverlapping(time1, duration1, time2, duration2) {
  const [h1, m1] = time1.split(':').map(Number);
  const start1 = h1 * 60 + m1;
  const end1 = start1 + duration1;

  const [h2, m2] = time2.split(':').map(Number);
  const start2 = h2 * 60 + m2;
  const end2 = start2 + duration2;

  return start1 < end2 && start2 < end1;
}

async function findConflicts(professionalId, date, time, duration, excludeId = null) {
  const appointments = await prisma.appointment.findMany({
    where: {
      professionalId,
      date: new Date(date),
      status: { not: 'cancelled' },
      id: excludeId ? { not: excludeId } : undefined,
    },
  });

  return appointments.filter(apt => isOverlapping(time, duration, apt.time, apt.duration));
}

function generateRecurringDates(startDate, frequency, durationMonths) {
  const dates = [];
  let current = new Date(startDate);
  const endDate = new Date(startDate);
  endDate.setMonth(endDate.getMonth() + durationMonths);

  // We already have the first date from the original request
  // So we start from the next one
  const increment = frequency === 'weekly' ? 7 : 14;
  
  while (true) {
    // Add increment to current date
    current = new Date(current.getTime() + increment * 24 * 60 * 60 * 1000);
    if (current > endDate) break;
    dates.push(new Date(current));
  }
  return dates;
}

// GET /api/consultas
router.get('/', requireScope('private', 'clinic'), async (req, res) => {
  try {
    const { date, status, professional_id, startDate, endDate, patientId, coupleId } = req.query;
    const requestedProfessionalId = professional_id || req.query?.professionalId;
    const where = agendaWhere(req.access, requestedProfessionalId);
    if (!where) return res.status(403).json({ error: 'Sem permissão para ver esta agenda' });
    if (status) where.status = status;
    if (patientId) where.patientId = patientId;
    if (coupleId) where.coupleId = coupleId;

    if (startDate && endDate) {
      where.date = {
        gte: new Date(startDate + 'T00:00:00.000Z'),
        lte: new Date(endDate + 'T00:00:00.000Z')
      };
    } else if (date) {
      where.date = new Date(date + 'T00:00:00.000Z');
    }

    const appointments = await prisma.appointment.findMany({
      where,
      include: {
        patient: { select: { id: true, name: true } },
        couple: { select: { id: true, name: true } },
        professional: { select: { id: true, name: true, role: true } }
      },
      orderBy: [{ date: 'asc' }, { time: 'asc' }]
    });
    res.json(appointments.map((a) => tenant.visibleAppointment(req.access, a)));
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar consultas', details: err.message });
  }
});

// GET /api/consultas/:id
router.get('/:id', async (req, res) => {
  try {
    const appointment = await canAccessAppointment(req.access, req.params.id, 'agenda:read');
    if (!appointment) return res.status(404).json({ error: 'Consulta não encontrada' });
    // Prontuário e transcrição só para quem pode ler o prontuário deste psicólogo.
    const clinical = tenant.canReadRecord(req.access, appointment);
    const fullAppointment = await prisma.appointment.findFirst({
      where: { id: req.params.id },
      include: {
        patient: true,
        couple: { include: { patient1: true, patient2: true } },
        professional: { select: { id: true, name: true } },
        ...(clinical ? { records: { where: tenant.recordWhere(req.access) }, transcriptions: true } : {}),
      }
    });
    if (!fullAppointment) return res.status(404).json({ error: 'Consulta não encontrada' });
    if (!clinical) {
      fullAppointment.notes = undefined;
      fullAppointment.patient = tenant.stripClinicalPatientFields(req.access, fullAppointment.patient, { force: true });
      if (fullAppointment.couple) {
        fullAppointment.couple.patient1 = tenant.stripClinicalPatientFields(req.access, fullAppointment.couple.patient1, { force: true });
        fullAppointment.couple.patient2 = tenant.stripClinicalPatientFields(req.access, fullAppointment.couple.patient2, { force: true });
      }
    }
    res.json(tenant.visibleAppointment(req.access, fullAppointment));
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar consulta' });
  }
});

// POST /api/consultas
router.post('/', requireScope('private', 'clinic'), async (req, res) => {
  try {
    const scope = req.access.organizationId ? 'clinic' : 'private';
    const requestedPro = req.body?.professionalId || req.body?.professional_id;
    if (!requestedPro && !tenant.canSeeClinicalData(req.access)) {
      return res.status(400).json({ error: 'Selecione o psicólogo da consulta' });
    }
    const professionalId = await resolveProfessionalId(req.access, requestedPro, 'agenda:manage');
    if (!professionalId) return res.status(403).json({ error: 'Profissional fora da organização ou sem permissão' });
    const data = normalizeAppointmentInput(req.body, professionalId);
    data.professionalId = professionalId;
    data.scope = scope;
    if (req.access.organizationId) data.organizationId = req.access.organizationId;
    const validationError = validateAppointmentPayload(data);
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }
    const refError = await validateAppointmentRefs(req.access, data);
    if (refError) return res.status(404).json({ error: refError });

    const { recurring, recurrenceFrequency, recurrenceDuration } = req.body;

    // Check conflict for the primary appointment
    const conflicts = await findConflicts(data.professionalId, data.date, data.time, data.duration);
    if (conflicts.length > 0) {
      return res.status(409).json({ 
        error: 'Conflito de agenda', 
        details: 'Já existe um agendamento para este horário.',
        conflicts 
      });
    }

    if (recurring && recurrenceFrequency && recurrenceDuration) {
      const durationMonths = recurrenceDuration === '2m' ? 2 : 1;
      const recurringDates = generateRecurringDates(data.date, recurrenceFrequency, durationMonths);
      
      const allConflicts = [];
      for (const rDate of recurringDates) {
        const dateStr = rDate.toISOString().split('T')[0];
        const c = await findConflicts(data.professionalId, dateStr, data.time, data.duration);
        if (c.length > 0) {
          allConflicts.push({ date: dateStr, conflicts: c });
        }
      }

      if (allConflicts.length > 0) {
        return res.status(409).json({ 
          error: 'Conflitos nas recorrências', 
          details: 'Algumas datas da recorrência possuem conflitos.',
          recurringConflicts: allConflicts 
        });
      }

      // Create all in a transaction
      const results = await prisma.$transaction(async (tx) => {
        const first = await tx.appointment.create({
          data,
          include: {
            patient: { select: { id: true, name: true } },
            couple: { select: { id: true, name: true } }
          }
        });

        const others = await Promise.all(recurringDates.map(rDate => 
          tx.appointment.create({
            data: { ...data, date: rDate },
            include: {
              patient: { select: { id: true, name: true } },
              couple: { select: { id: true, name: true } }
            }
          })
        ));

        return [first, ...others];
      });

      return res.status(201).json(results[0]); // Return the first one as usual
    }

    const appointment = await prisma.appointment.create({
      data,
      include: {
        patient: { select: { id: true, name: true } },
        couple: { select: { id: true, name: true } }
      }
    });
    await logAudit(req, 'appointment.created', 'Appointment', appointment.id, {
      scope: appointment.scope,
      professionalId: appointment.professionalId,
      patientId: appointment.patientId,
    });
    if (req.access.organizationId && appointment.professionalId !== req.access.userId) {
      await notifyUsers(req.access.organizationId, [appointment.professionalId], 'agenda.created', 'Nova consulta da clínica', `Agendamento ${appointment.date?.toISOString?.().slice(0, 10) || ''} ${appointment.time || ''}`.trim(), {
        appointmentId: appointment.id,
        scope: 'clinic',
      });
    }
    res.status(201).json(appointment);
  } catch (err) {
    console.error('Erro ao criar consulta:', err);
    res.status(500).json({ error: 'Erro ao criar consulta', details: err.message });
  }
});

// PUT /api/consultas/:id
const REVIEW_FIRST = 'Confira o paciente desta consulta na agenda antes de continuar.';
const OPEN_STATUSES = ['scheduled', 'confirmed', 'pending', 'pending_approval'];

// PUT /api/consultas/:id/paciente - confirma quem é o paciente ou troca pelo cadastro certo
router.put('/:id/paciente', async (req, res) => {
  try {
    const allowed = await canAccessAppointment(req.access, req.params.id, 'agenda:manage');
    const appointment = allowed && await prisma.appointment.findFirst({
      where: { id: allowed.id }, include: { patient: { select: { id: true, name: true, sessionValue: true } } },
    });
    if (!appointment?.patient) return res.status(404).json({ error: 'Consulta não encontrada' });
    const { patientId, savePhone } = req.body || {};
    const target = await canAccessPatient(req.access, patientId, savePhone ? 'patient:manage' : 'patient:read');
    if (!target) return res.status(404).json({ error: 'Paciente não encontrado nesta clínica' });

    const previous = appointment.patient;
    const swapping = target.id !== previous.id;
    if (swapping) {
      const [records, payments] = await Promise.all([
        prisma.record.count({ where: { appointmentId: appointment.id } }),
        prisma.payment.count({ where: { appointmentId: appointment.id } }),
      ]);
      // Enquanto não foi conferida, a consulta não gerou cobrança: ainda dá para trocar.
      const closed = !appointment.patientReview && (!OPEN_STATUSES.includes(appointment.status) || appointment.attended);
      if (closed || records || payments) {
        return res.status(409).json({ error: 'Esta consulta já foi realizada, cobrada ou tem prontuário. O paciente não pode mais ser trocado.' });
      }
    }

    const reviewed = swapping && appointment.attended ? [appointment] : [];
    const updated = await prisma.$transaction(async (tx) => {
      if (savePhone && appointment.contactPhone) {
        await tx.patient.update({ where: { id: target.id }, data: { phone: appointment.contactPhone } });
      }
      if (!swapping) {
        // Confirmar vale para todas as consultas que este telefone pediu para o paciente.
        reviewed.push(...await tx.appointment.findMany({ where: { patientId: target.id, contactPhone: appointment.contactPhone, patientReview: { not: null }, attended: true } }));
        await tx.appointment.updateMany({ where: { patientId: target.id, contactPhone: appointment.contactPhone, patientReview: { not: null } }, data: { patientReview: null } });
      } else {
        const { sessionValue } = await tx.patient.findUnique({ where: { id: target.id }, select: { sessionValue: true } });
        const usesDefault = Number(appointment.value || 0) === Number(previous.sessionValue || 0);
        await tx.appointment.updateMany({
          where: { id: appointment.id },
          data: { patientId: target.id, patientReview: null, ...(usesDefault ? { value: sessionValue || 0 } : {}) },
        });
        // O cadastro repetido que o WhatsApp criou sai de uso: inativo e sem telefone, para não ser reconhecido de novo.
        const [appointments, records] = await Promise.all([
          tx.appointment.count({ where: { patientId: previous.id } }),
          tx.record.count({ where: { patientId: previous.id } }),
        ]);
        if (appointment.patientReview === 'new' && !appointments && !records) {
          await tx.patient.update({ where: { id: previous.id }, data: { status: 'inactive', phone: null } });
        }
      }
      return tx.appointment.findUnique({
        where: { id: appointment.id },
        include: {
          patient: { select: { id: true, name: true } },
          couple: { select: { id: true, name: true } },
          professional: { select: { id: true, name: true, role: true } },
        },
      });
    });
    // Sessões já realizadas estavam com a cobrança esperando esta conferência.
    for (const { id, professionalId } of reviewed) await ensureAppointmentReceivable({ id }, professionalId);
    await logAudit(req, swapping ? 'agenda.patient_changed' : 'agenda.patient_confirmed', 'Appointment', appointment.id, {
      patientId: target.id, ...(swapping ? { previousPatientId: previous.id } : {}), telefoneAtualizado: Boolean(savePhone),
    });
    res.json(updated);
  } catch (err) {
    console.error('Erro ao conferir paciente:', err);
    res.status(500).json({ error: 'Erro ao conferir o paciente' });
  }
});

router.put('/:id', async (req, res) => {
  try {
    const existing = await canAccessAppointment(req.access, req.params.id, 'agenda:manage');
    if (!existing) return res.status(404).json({ error: 'Consulta não encontrada' });
    const data = normalizeAppointmentInput(req.body, existing.professionalId);
    delete data.professionalId;
    // Secretária e dono podem trocar o psicólogo da consulta.
    const requestedPro = dataRequestProfessionalId(req.body);
    if (requestedPro && requestedPro !== 'all' && requestedPro !== existing.professionalId) {
      const professionalId = await resolveProfessionalId(req.access, requestedPro, 'agenda:manage');
      if (!professionalId) return res.status(403).json({ error: 'Profissional fora da organização ou sem permissão' });
      data.professionalId = professionalId;
    }
    if ((data.attended === true || data.status === 'completed')
      && (await prisma.appointment.findFirst({ where: { id: existing.id } }))?.patientReview) {
      return res.status(409).json({ error: REVIEW_FIRST });
    }
    const refError = await validateAppointmentRefs(req.access, data);
    if (refError) return res.status(404).json({ error: refError });
    const validationError = validateAppointmentPayload({ ...data, professionalId: existing.professionalId, type: data.type || 'individual' });
    if (validationError && validationError !== 'Paciente é obrigatório') {
      return res.status(400).json({ error: validationError });
    }

    // Check conflict (excluding current appointment)
    if (data.date && data.time && data.duration) {
      const conflicts = await findConflicts(data.professionalId || existing.professionalId, data.date, data.time, data.duration, req.params.id);
      if (conflicts.length > 0) {
        return res.status(409).json({
          error: 'Conflito de agenda',
          details: 'Já existe um agendamento para este horário.',
          conflicts
        });
      }
    }

    const appointment = await prisma.appointment.updateMany({
      where: { id: req.params.id },
      data
    });
    if (appointment.count === 0) return res.status(404).json({ error: 'Consulta não encontrada' });
    const updated = await prisma.appointment.findUnique({
      where: { id: req.params.id },
      include: {
        patient: { select: { id: true, name: true } },
        couple: { select: { id: true, name: true } }
      }
    });
    res.json(updated);
  } catch (err) {
    console.error('Erro ao atualizar consulta:', err);
    res.status(500).json({ error: 'Erro ao atualizar consulta', details: err.message });
  }
});

async function assertAppointmentOwnership(context, id, capability) {
  const allowed = await canAccessAppointment(context, id, capability || 'agenda:manage');
  if (!allowed) return null;
  return prisma.appointment.findFirst({ where: { id } });
}

// POST /api/consultas/:id/cancel
router.post('/:id/cancel', async (req, res) => {
  try {
    const existing = await assertAppointmentOwnership(req.access, req.params.id, 'agenda:manage');
    if (!existing) return res.status(404).json({ error: 'Consulta não encontrada' });
    await prisma.appointment.update({
      where: { id: req.params.id },
      data: { status: 'cancelled', attended: false },
    });
    await removeAppointmentReceivable(existing, existing.professionalId);
    await logAudit(req, 'appointment.cancelled', 'Appointment', req.params.id, { scope: existing.scope });
    res.json({ message: 'Consulta cancelada' });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao cancelar consulta' });
  }
});

async function ensureAppointmentReceivable(appointment, professionalId) {
  const fullAppointment = appointment.patient
    ? appointment
    : await prisma.appointment.findFirst({
        where: { id: appointment.id },
        include: {
          patient: true,
          professional: { select: { organizationId: true } },
        },
      });
  if (!fullAppointment) return null;
  return ensureReceivableForAppointment(fullAppointment, professionalId, prisma);
}

async function removeAppointmentReceivable(appointment, professionalId) {
  const fullAppointment = appointment.patient
    ? appointment
    : await prisma.appointment.findFirst({
        where: { id: appointment.id },
        include: { patient: true },
      });
  const value = fullAppointment?.patient
    ? sessionBillingValue(fullAppointment, fullAppointment.patient)
    : (appointment.value ? Number(appointment.value) : 0);
  await removeReceivableForAppointment(appointment.id, professionalId, value, prisma);
}

// POST /api/consultas/:id/attend - mark attendance and auto-create receivable
router.post('/:id/attend', async (req, res) => {
  try {
    const apt = await assertAppointmentOwnership(req.access, req.params.id, 'agenda:manage');
    if (!apt) return res.status(404).json({ error: 'Consulta não encontrada' });
    if (apt.patientReview) return res.status(409).json({ error: REVIEW_FIRST });
    const fullApt = await prisma.appointment.findFirst({
      where: { id: req.params.id },
      include: { patient: true },
    });

    await prisma.appointment.update({
      where: { id: req.params.id },
      data: { attended: true, status: 'completed' }
    });

    const account = await ensureAppointmentReceivable(fullApt, fullApt.professionalId);
    await logAudit(req, 'appointment.attended', 'Appointment', req.params.id, { scope: fullApt.scope });
    res.json({
      message: account
        ? 'Comparecimento registrado e cobrança gerada'
        : 'Comparecimento registrado',
      receivableCreated: !!account,
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao registrar comparecimento', details: err.message });
  }
});

// POST /api/consultas/:id/miss - mark as no-show, optionally charging the session
router.post('/:id/miss', async (req, res) => {
  try {
    const charge = req.body?.charge !== false; // default true
    const apt = await assertAppointmentOwnership(req.access, req.params.id, 'agenda:manage');
    if (!apt) return res.status(404).json({ error: 'Consulta não encontrada' });
    if (charge && apt.patientReview) return res.status(409).json({ error: REVIEW_FIRST });

    await prisma.appointment.update({
      where: { id: req.params.id },
      data: {
        attended: false,
        status: charge ? 'missed_charged' : 'missed_free',
      },
    });

    let account = null;
    if (charge) {
      const fullApt = await prisma.appointment.findFirst({ where: { id: req.params.id }, include: { patient: true } });
      account = await ensureAppointmentReceivable(fullApt, fullApt.professionalId);
    } else {
      await removeAppointmentReceivable(apt, apt.professionalId);
    }
    await logAudit(req, 'appointment.missed', 'Appointment', req.params.id, { scope: apt.scope, charge });

    res.json({
      message: charge ? 'Falta registrada com cobrança' : 'Falta registrada sem cobrança',
      receivableCreated: !!account,
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao registrar falta', details: err.message });
  }
});

// POST /api/consultas/:id/reset-status - back to scheduled / pending
router.post('/:id/reset-status', async (req, res) => {
  try {
    const apt = await assertAppointmentOwnership(req.access, req.params.id, 'agenda:manage');
    if (!apt) return res.status(404).json({ error: 'Consulta não encontrada' });
    await prisma.appointment.update({
      where: { id: apt.id },
      data: { attended: false, status: 'scheduled' },
    });
    await removeAppointmentReceivable(apt, apt.professionalId);
    res.json({ message: 'Status revertido' });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao reverter status', details: err.message });
  }
});

// GET /api/consultas/sessions-by-patient?month=YYYY-MM
// Returns patients grouped with their sessions in the month + status
router.get('/sessions-by-patient/list', requireScope('private', 'clinic'), async (req, res) => {
  try {
    const { month } = req.query;
    const scopeWhere = agendaWhere(req.access, req.query?.professionalId || req.query?.professional_id);
    if (!scopeWhere) return res.status(403).json({ error: 'Sem permissão para ver esta agenda' });
    const financeWhere = tenant.accountWhere(req.access);
    if (!financeWhere) return res.status(403).json({ error: 'Sem permissão para ver cobranças' });
    const now = new Date();
    const [y, m] = month
      ? month.split('-').map(Number)
      : [now.getFullYear(), now.getMonth() + 1];
    const start = new Date(y, m - 1, 1);
    const end = new Date(y, m, 0, 23, 59, 59);

    const appointments = await prisma.appointment.findMany({
      where: {
        ...scopeWhere,
        date: { gte: start, lte: end },
        type: { not: 'blocked' },
      },
      include: {
        patient: { select: { id: true, name: true, sessionValue: true, billingMode: true } },
        couple: { select: { id: true, name: true } },
      },
      orderBy: [{ date: 'asc' }, { time: 'asc' }],
    });

    // Map appointment -> linked receivable status (if any)
    const apptIds = appointments.map(a => a.id);
    const accounts = apptIds.length
      ? await prisma.account.findMany({
          where: {
            ...financeWhere,
            type: 'receivable',
            OR: apptIds.map(id => ({ notes: { contains: `appointment_id:${id}` } })),
          },
          select: { id: true, status: true, notes: true, value: true, paidAt: true },
        })
      : [];

    const acctByAppt = {};
    accounts.forEach(a => {
      const m = a.notes && a.notes.match(/appointment_id:([a-f0-9-]+)/);
      if (m) acctByAppt[m[1]] = a;
    });

    // Group by patient/couple
    const groups = {};
    for (const apt of appointments) {
      const key = apt.patientId || apt.coupleId || 'unknown';
      if (!groups[key]) {
        groups[key] = {
          id: key,
          name: apt.patient?.name || apt.couple?.name || 'Sem paciente',
          billingMode: apt.patient?.billingMode || 'per_session',
          sessionValue: apt.patient?.sessionValue ? Number(apt.patient.sessionValue) : null,
          sessions: [],
          totals: { attended: 0, missed: 0, pending: 0, totalValue: 0, paidValue: 0, dueValue: 0 },
        };
      }
      const acct = acctByAppt[apt.id] || null;
      const value = apt.value
        ? Number(apt.value)
        : (apt.patient?.sessionValue ? Number(apt.patient.sessionValue) : 0);
      const session = {
        id: apt.id,
        date: apt.date,
        time: apt.time,
        duration: apt.duration,
        type: apt.type,
        mode: apt.mode,
        status: apt.status, // scheduled, completed, missed_charged, missed_free, cancelled
        attended: apt.attended,
        value,
        accountId: acct?.id || null,
        accountStatus: acct?.status || null,
        accountPaidAt: acct?.paidAt || null,
      };
      groups[key].sessions.push(session);
      if (apt.attended) groups[key].totals.attended += 1;
      else if (apt.status === 'missed_charged' || apt.status === 'missed_free') groups[key].totals.missed += 1;
      else groups[key].totals.pending += 1;
      if (acct) {
        groups[key].totals.totalValue += Number(acct.value);
        if (acct.status === 'paid') groups[key].totals.paidValue += Number(acct.value);
        else groups[key].totals.dueValue += Number(acct.value);
      }
    }

    res.json({
      month: `${y}-${String(m).padStart(2, '0')}`,
      patients: Object.values(groups).sort((a, b) => a.name.localeCompare(b.name)),
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar sessões por paciente', details: err.message });
  }
});

// POST /api/consultas/:id/approve - approve a pending_approval appointment
router.post('/:id/approve', async (req, res) => {
  try {
    const apt = await assertAppointmentOwnership(req.access, req.params.id, 'agenda:manage');
    if (!apt || apt.status !== 'pending_approval') return res.status(404).json({ error: 'Consulta não encontrada ou já aprovada' });
    const updated = await prisma.appointment.update({
      where: { id: apt.id },
      data: { status: 'scheduled' }
    });
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao aprovar consulta', details: err.message });
  }
});

// POST /api/consultas/:id/reject - reject a pending_approval appointment
router.post('/:id/reject', async (req, res) => {
  try {
    const apt = await prisma.appointment.findFirst({ where: { id: req.params.id } });
    if (!apt) return res.status(404).json({ error: 'Consulta não encontrada' });
    const owned = await assertAppointmentOwnership(req.access, req.params.id, 'agenda:manage');
    if (!owned || apt.status !== 'pending_approval') return res.status(404).json({ error: 'Consulta não encontrada' });
    const updated = await prisma.appointment.update({
      where: { id: apt.id },
      data: { status: 'cancelled', notes: (apt.notes ? apt.notes + ' | ' : '') + 'Rejeitado pelo profissional' }
    });
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao rejeitar consulta', details: err.message });
  }
});

module.exports = router;
