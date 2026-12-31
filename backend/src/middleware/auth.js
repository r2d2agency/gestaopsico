const jwt = require('jsonwebtoken');
const prisma = require('../db');

const JWT_SECRET = resolveJwtSecret();

/**
 * Em produção o segredo é obrigatório: com o valor padrão qualquer pessoa
 * poderia gerar tokens válidos para qualquer usuário.
 */
function resolveJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (secret && secret !== 'change-me-in-production') return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET não configurado. Defina um segredo forte antes de iniciar em produção.');
  }
  console.warn('[auth] JWT_SECRET ausente: usando segredo de desenvolvimento. Não use em produção.');
  return 'dev-only-secret-change-me';
}

/**
 * Motivo do bloqueio da conta, ou null se ela pode entrar. Vale para o login e
 * para toda requisição: desativar a pessoa corta o acesso na hora, mesmo com o
 * token ainda válido.
 */
async function accountBlock(user) {
  if (user.status !== 'active') return 'Conta desativada';
  if (user.role === 'superadmin' || !user.organizationId) return null;
  if (user.organization && user.organization.status !== 'active') return 'Organização inativa ou suspensa';
  if (user.role === 'patient') return null;
  const member = await prisma.clinicMember.findUnique({
    where: { organizationId_userId: { organizationId: user.organizationId, userId: user.id } },
    select: { status: true },
  });
  return member && member.status !== 'active' ? 'Seu acesso à clínica está desativado' : null;
}

async function authMiddleware(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token não fornecido' });
  }

  let userId;
  try {
    userId = jwt.verify(header.split(' ')[1], JWT_SECRET).userId;
  } catch {
    return res.status(401).json({ error: 'Token inválido' });
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, status: true, organizationId: true, organization: { select: { status: true } } },
    });
    if (!user) return res.status(401).json({ error: 'Token inválido' });
    const blocked = await accountBlock(user);
    if (blocked) return res.status(403).json({ error: blocked });
  } catch (err) {
    return res.status(500).json({ error: 'Erro de autorização', details: err.message });
  }
  req.userId = userId;
  return next();
}

function generateToken(userId) {
  return jwt.sign({ userId }, JWT_SECRET, { expiresIn: '7d' });
}

module.exports = { accountBlock, authMiddleware, generateToken, JWT_SECRET };
