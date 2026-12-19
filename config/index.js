'use strict';
try { require('dotenv').config(); } catch { /* dotenv optional: platform env vars are used in production */ }

const env = process.env;
module.exports = {
  nodeEnv: env.NODE_ENV || 'development',
  isProd: env.NODE_ENV === 'production',
  port: parseInt(env.PORT || '3000', 10),
  databaseUrl: env.DATABASE_URL,
  databaseSsl: env.DATABASE_SSL !== 'false' && env.NODE_ENV === 'production',
  websiteUrl: (env.WEBSITE_URL || 'http://localhost:3000').replace(/\/$/, ''),
  apiBaseUrl: env.API_BASE_URL || '',
  sessionSecret: env.SESSION_SECRET || 'dev-only-change-me',
  dataEncryptionKey: env.DATA_ENCRYPTION_KEY || '', // 64 hex chars (32 bytes)
  bots: {
    sellerToken: env.BOT_TOKEN || '',
    supportToken: env.SUPPORT_BOT_TOKEN || '',
    mode: env.BOT_MODE || 'polling', // polling | webhook (never both)
    webhookSecret: env.TELEGRAM_WEBHOOK_SECRET || '',
    sellerUsername: env.TELEGRAM_SELLER_USERNAME || '',
    supportUsername: env.TELEGRAM_SUPPORT_USERNAME || '',
  },
  superAdminTelegramId: env.ADMIN_TELEGRAM_ID || '',
  email: {
    host: env.EMAIL_HOST, port: parseInt(env.EMAIL_PORT || '587', 10),
    user: env.EMAIL_USER, pass: env.EMAIL_PASSWORD, from: env.EMAIL_FROM || 'FINZO CLOUD <no-reply@localhost>',
  },
  storageDir: env.STORAGE_DIR || require('path').join(__dirname, '..', 'storage'),
  runBotsInWeb: env.RUN_BOTS_IN_WEB !== 'false',
};
