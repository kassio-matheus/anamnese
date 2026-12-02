import nodemailer from "nodemailer";
import { query, transaction } from "./db.js";
import {
  hash,
  httpError,
  passwordHash,
  safeEqual,
  setSession,
  token,
} from "./security.js";

export const recoveryAvailable = () =>
  Boolean(
    process.env.SMTP_URL &&
    process.env.RECOVERY_FROM &&
    process.env.APP_PUBLIC_URL,
  );

export async function recover(email) {
  if (!recoveryAvailable())
    throw httpError(
      503,
      "A recuperação por e-mail ainda precisa ser configurada.",
    );
  const code = token();
  const result = await query(
    `INSERT INTO geminios.password_resets(token_hash,user_id,expires_at)
    SELECT $1,id,now()+interval '30 minutes' FROM geminios.accounts WHERE email=$2 RETURNING user_id`,
    [hash(code), email],
  );
  if (!result.rowCount) return;
  const url = new URL("/redefinir-senha", process.env.APP_PUBLIC_URL);
  url.hash = code;
  try {
    await nodemailer
      .createTransport(process.env.SMTP_URL, {
        connectionTimeout: 10000,
        socketTimeout: 15000,
      })
      .sendMail({
        from: process.env.RECOVERY_FROM,
        to: email,
        subject: "Redefinição de senha do Geminesis",
        text:
          "Use este link em até 30 minutos para redefinir sua senha:\n" +
          url.href,
      });
  } catch {
    await query("DELETE FROM geminios.password_resets WHERE token_hash=$1", [
      hash(code),
    ]);
    console.error("Não foi possível entregar e-mail de recuperação.");
  }
}

export async function updatePassword(res, { code, userId, current, password }) {
  const updated = await passwordHash(password);
  const id = await transaction(async (q) => {
    const {
      rows: [user],
    } = await q(
      `SELECT id,password FROM geminios.accounts WHERE id=COALESCE($1::uuid,
      (SELECT user_id FROM geminios.password_resets WHERE token_hash=$2 AND expires_at>now())) FOR UPDATE`,
      [userId ?? null, code ? hash(code) : null],
    );
    if (!user)
      throw httpError(
        422,
        "O link de recuperação expirou ou já foi utilizado.",
      );
    if (code) {
      const claimed = await q(
        "DELETE FROM geminios.password_resets WHERE token_hash=$1 AND user_id=$2 AND expires_at>now()",
        [hash(code), user.id],
      );
      if (!claimed.rowCount)
        throw httpError(
          422,
          "O link de recuperação expirou ou já foi utilizado.",
        );
    } else if (
      !safeEqual(
        await passwordHash(current, user.password.split(":")[0]),
        user.password,
      )
    ) {
      throw httpError(422, "A senha atual está incorreta.");
    }
    await q("UPDATE geminios.accounts SET password=$2 WHERE id=$1", [
      user.id,
      updated,
    ]);
    await q("DELETE FROM geminios.sessions WHERE user_id=$1", [user.id]);
    await q("DELETE FROM geminios.password_resets WHERE user_id=$1", [user.id]);
    return user.id;
  });
  await setSession(res, id);
}
