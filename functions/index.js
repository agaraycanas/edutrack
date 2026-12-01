import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { setGlobalOptions } from 'firebase-functions/v2';
import { defineSecret } from 'firebase-functions/params';
import admin from 'firebase-admin';
import nodemailer from 'nodemailer';

if (!admin.apps.length) {
  admin.initializeApp();
}

// Todas las funciones corren exclusivamente en Madrid (europe-southwest1)
setGlobalOptions({
  region: 'europe-southwest1',
  maxInstances: 10,
});

const SMTP_USER = defineSecret('SMTP_USER');
const SMTP_PASS = defineSecret('SMTP_PASS');

const ALLOWED_TEST_EMAILS = new Set([
  'agaraycanas@educa.madrid.org',
  'alberto.garay.canas@gmail.com',
]);

function buildEducaTransporter(user, pass, port = 465) {
  return nodemailer.createTransport({
    host: 'smtp01.educa.madrid.org',
    port,
    secure: port === 465, // 465 = SSL/TLS directo, 587 = STARTTLS
    auth: { user, pass },
    connectionTimeout: 12000,
    greetingTimeout: 12000,
    socketTimeout: 15000,
  });
}

/**
 * Función temporal de diagnóstico (solo superadmin) para verificar si
 * smtp01.educa.madrid.org acepta envíos desde Google Cloud (europe-southwest1).
 */
export const testEducaMadridSmtp = onCall(
  {
    region: 'europe-southwest1',
    secrets: [SMTP_USER, SMTP_PASS],
  },
  async (request) => {
    const callerEmail = (request.auth?.token?.email || '').toLowerCase();
    if (!callerEmail || !ALLOWED_TEST_EMAILS.has(callerEmail)) {
      throw new HttpsError('permission-denied', 'Solo autorizado para pruebas del administrador.');
    }

    const rawUser = SMTP_USER.value().trim();
    const smtpPass = SMTP_PASS.value().replace(/[\r\n]+$/, '');
    const baseUser = rawUser.includes('@') ? rawUser.split('@')[0] : rawUser;
    const fullEmail = `${baseUser}@educa.madrid.org`;
    const port = request.data?.port === 587 ? 587 : 465;

    const candidates = rawUser.includes('@') ? [fullEmail, baseUser] : [baseUser, fullEmail];
    const errors = [];

    for (const candidateUser of candidates) {
      try {
        const transporter = buildEducaTransporter(candidateUser, smtpPass, port);
        await transporter.verify();

        const info = await transporter.sendMail({
          from: `EduTrack <${fullEmail}>`,
          to: 'agaraycanas@educa.madrid.org',
          subject: 'Prueba SMTP EducaMadrid desde Google Cloud (Madrid)',
          text: `Conexión SMTP verificada correctamente desde europe-southwest1 usando smtp01.educa.madrid.org:${port} (auth user: ${candidateUser}).`,
        });

        return {
          ok: true,
          host: 'smtp01.educa.madrid.org',
          port,
          authUserFormat: candidateUser.includes('@') ? 'correo_completo' : 'solo_usuario',
          from: fullEmail,
          messageId: info.messageId,
        };
      } catch (err) {
        errors.push(`${candidateUser.includes('@') ? 'correo_completo' : 'solo_usuario'}: ${err?.code || ''} ${err?.responseCode || ''} - ${err?.message || 'Error'}`);
      }
    }

    throw new HttpsError(
      'internal',
      `Fallo SMTP (${port}): ${errors.join(' | ')}`
    );
  }
);
