import assert from "node:assert/strict";
import { test } from "node:test";
import {
  passwordHash,
  safeEqual,
  sessionCookie,
  token,
} from "../server/security.js";

test("somente o cookie de sessão completo identifica uma sessão", () => {
  const value = token();
  const parse = (cookie) => sessionCookie({ headers: { cookie } });
  assert.equal(
    parse(`tema=claro; geminios_session=${value}; idioma=pt`),
    value,
  );
  for (const cookie of [
    undefined,
    `outro_geminios_session=${value}`,
    `geminios_session=${value.slice(1)}`,
    `geminios_session=${value}a`,
  ])
    assert.equal(parse(cookie), undefined);
});

test("cada cadastro usa um salt próprio e o login distingue a senha correta", async () => {
  const password = "senha-sintetica-de-teste";
  const first = await passwordHash(password);
  const second = await passwordHash(password);
  const [salt] = first.split(":");
  assert.notEqual(salt, second.split(":")[0]);
  assert.equal(safeEqual(first, await passwordHash(password, salt)), true);
  assert.equal(
    safeEqual(first, await passwordHash("outra-senha-de-teste", salt)),
    false,
  );
});
