const jwt = require('jsonwebtoken');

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

function authMiddleware(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token não fornecido' });
  }

  try {
    const token = header.split(' ')[1];
    const decoded = jwt.verify(token, JWT_SECRET);
    req.userId = decoded.userId;
    next();
  } catch {
    return res.status(401).json({ error: 'Token inválido' });
  }
}

function generateToken(userId) {
  return jwt.sign({ userId }, JWT_SECRET, { expiresIn: '7d' });
}

module.exports = { authMiddleware, generateToken, JWT_SECRET };
