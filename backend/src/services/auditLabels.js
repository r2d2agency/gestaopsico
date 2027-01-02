/** Auditoria em português: o que cada ação gravada quer dizer, por área. */
const AREAS = {
  prontuarios: {
    'record.read': 'Abriu um prontuário',
    'record.created': 'Criou um registro no prontuário',
    'record.updated': 'Alterou um registro do prontuário',
  },
  pacientes: {
    'patient.created': 'Cadastrou o paciente',
    'patient.updated': 'Alterou o cadastro do paciente',
    'patient.archived': 'Arquivou o paciente',
    'patient.restored': 'Reativou o paciente',
    'patient.deleted': 'Excluiu o cadastro do paciente',
    'patient.portal_access_created': 'Criou o acesso ao portal',
    'patient.portal_access_updated': 'Alterou o acesso ao portal',
    'clinic.patient_shared': 'Compartilhou o paciente com outro psicólogo',
  },
  agenda: {
    'appointment.created': 'Marcou a consulta',
    'appointment.updated': 'Alterou a consulta',
    'appointment.attended': 'Registrou comparecimento',
    'appointment.missed': 'Registrou falta',
    'appointment.reset': 'Desfez o registro de presença',
    'appointment.cancelled': 'Cancelou a consulta',
    'appointment.approved': 'Aprovou o pedido de consulta',
    'appointment.rejected': 'Recusou o pedido de consulta',
    'appointment.blocked': 'Bloqueou horários na agenda',
    'agenda.patient_confirmed': 'Conferiu o paciente da consulta',
    'agenda.patient_changed': 'Trocou o paciente da consulta',
    'gleego.appointment_created': 'Marcou a consulta',
    'gleego.appointment_rescheduled': 'Remarcou a consulta',
    'gleego.appointment_confirmed': 'Confirmou a consulta',
    'gleego.appointment_cancelled': 'Cancelou a consulta',
  },
  financeiro: {
    'account.updated': 'Alterou a conta',
    'account.deleted': 'Excluiu a conta',
    'account.bulk_paid': 'Registrou pagamentos',
    'payout.agreement_created': 'Criou uma regra de repasse',
    'payout.paid': 'Registrou o repasse',
    'payout.undone': 'Desfez o repasse',
  },
  mensagens: {
    'mensagens.agendada': 'Agendou uma mensagem',
    'mensagens.cancelada': 'Cancelou uma mensagem',
    'mensagens.cobranca_enviada': 'Enviou uma cobrança',
    'mensagens.cobranca_pulada': 'Pulou uma cobrança automática',
    'mensagens.prevista_pulada': 'Pulou uma mensagem automática',
    'mensagens.paciente_saiu': 'Parou as mensagens do paciente',
    'mensagens.paciente_voltou': 'Voltou a enviar mensagens ao paciente',
    'mensagens.automacao_criada': 'Criou uma mensagem automática',
    'mensagens.automacao_alterada': 'Alterou uma mensagem automática',
    'mensagens.automacao_excluida': 'Excluiu uma mensagem automática',
    'mensagens.configuradas': 'Alterou a configuração das mensagens',
  },
  equipe: {
    'team.member_created': 'Adicionou à equipe',
    'team.role_changed': 'Alterou o acesso de',
    'team.status_changed': 'Alterou a situação de',
    'team.password_reset': 'Trocou a senha de',
    'team.extra_permissions_removed': 'Retirou o acesso extra de',
    'admin.user_role_changed': 'Alterou o papel de',
    'admin.user_status_changed': 'Alterou a situação de',
    'admin.user_password_reset': 'Trocou a senha de',
    'admin.assisted_access': 'Acessou a conta de',
  },
  clinica: {
    'clinic.ai_key_saved': 'Cadastrou a chave da OpenAI',
    'clinic.ai_key_removed': 'Removeu a chave da OpenAI',
    'gleego.access_created': 'Criou um acesso do Whats Gleego',
    'gleego.access_updated': 'Alterou um acesso do Whats Gleego',
    'gleego.access_revoked': 'Removeu um acesso do Whats Gleego',
    'gleego.key_rotated': 'Trocou a chave de um acesso do Whats Gleego',
    'admin.organization_updated': 'Alterou os dados da clínica',
    'admin.organization_status_changed': 'Alterou a situação da clínica',
  },
};
const LABELS = Object.assign({}, ...Object.values(AREAS));

const brDay = (date) => new Date(date).toISOString().slice(0, 10).split('-').reverse().join('/');
const money = (value) => Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const join = (...parts) => parts.filter(Boolean).join(', ') || null;
const unique = (list) => [...new Set(list.filter(Boolean))];

/** Nomes do que cada evento tocou, sempre dentro da clínica. Só nomes e datas: nada clínico. */
async function loadSubjects(prisma, organizationId, events) {
  const ids = (type) => unique(events.filter((e) => e.entityType === type).map((e) => e.entityId));
  const detail = (key) => unique(events.map((e) => e.details?.[key]));
  const find = (model, list, select) => (list.length
    ? prisma[model].findMany({ where: { id: { in: list }, organizationId }, select: { id: true, ...select } })
    : []);
  const who = { patient: { select: { name: true } }, couple: { select: { name: true } } };
  const [appointments, records, accounts, messages, accesses] = await Promise.all([
    find('appointment', ids('Appointment'), { date: true, time: true, ...who }),
    find('record', ids('Record'), { date: true, ...who }),
    find('account', ids('Account'), { description: true, value: true }),
    find('outboundMessage', ids('OutboundMessage'), { patientId: true }),
    find('gleegoAccess', ids('GleegoAccess'), { name: true }),
  ]);
  const [patients, people] = await Promise.all([
    find('patient', unique([...ids('Patient'), ...detail('patientId'), ...messages.map((m) => m.patientId)]), { name: true }),
    find('user', unique([...ids('User'), ...detail('professionalId'), ...events.map((e) => e.actorId)]), { name: true }),
  ]);
  const byId = (list) => new Map(list.map((x) => [x.id, x]));
  const maps = {
    Appointment: byId(appointments), Record: byId(records), Account: byId(accounts),
    OutboundMessage: byId(messages), GleegoAccess: byId(accesses), Patient: byId(patients), User: byId(people),
  };

  return (event) => {
    const row = maps[event.entityType]?.get(event.entityId);
    const d = event.details || {};
    const person = maps.User.get(d.professionalId)?.name;
    const patient = maps.Patient.get(d.patientId)?.name;
    if (event.action === 'appointment.blocked') return join(person, d.from && brDay(d.from) + (d.to !== d.from ? ` a ${brDay(d.to)}` : ''));
    if (event.entityType === 'Appointment') return join(row?.patient?.name || row?.couple?.name || patient, row && `${brDay(row.date)} às ${row.time}`);
    if (event.entityType === 'Record') return join(row?.patient?.name || row?.couple?.name || patient, row && `sessão de ${brDay(row.date)}`);
    if (event.entityType === 'Account') return d.count ? `${d.count} conta(s)` : join(row?.description || d.description, (row || d.value) && money(row?.value ?? d.value));
    if (event.entityType === 'OutboundMessage') return patient || maps.Patient.get(row?.patientId)?.name || null;
    if (event.entityType === 'PayoutRun') return join(person, d.month && d.month.split('-').reverse().join('/'), d.amount && money(d.amount));
    if (event.entityType === 'CompensationAgreement') return join(person, patient);
    return row?.name || d.name || null;
  };
}

/** Quem fez. As ações do Whats Gleego não têm pessoa: vale o nome do acesso. */
function actorName(event) {
  if (event.details?.origem === 'whats_gleego') return `Whats Gleego${event.details.acesso ? ` (${event.details.acesso})` : ''}`;
  return event.actor?.name || 'Sistema';
}

module.exports = { AREAS, LABELS, actorName, loadSubjects };
