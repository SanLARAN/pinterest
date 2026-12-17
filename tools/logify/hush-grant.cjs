'use strict';
// Provider-side helper for Logify. The grant is in process memory only.
// The HUSH key is independent from Justify's persistent authorization.
module.exports = function createHushGrant({ wire, current, check, token, now = Date.now }) {
  let grant;
  const revoke = () => { grant = null; };
  async function connect(nonce, renew, approve) {
    const deny = () => { throw Error('denied'); };
    if (!/^[a-f0-9]{32}$/.test(nonce)) deny();
    const request = () => wire.read(nonce + '.request');
    const input = request(), owner = current()?.user.id;
    if (!owner || input?.kind !== 'hush' || typeof input.key !== 'string' ||
        !input.key.startsWith('-----BEGIN PUBLIC KEY-----') || input.key.length > 1000 ||
        !Number.isSafeInteger(input.time)) deny();
    const fingerprint = wire.fingerprint(input.key);
    const valid = () => current()?.user.id === owner && Math.abs(now() - input.time) <= 180000 &&
      request()?.key === input.key && (!renew || (grant?.owner === owner &&
        grant.fingerprint === fingerprint && grant.until > now()));
    if (!valid()) deny();
    if (!renew && !await approve(fingerprint.slice(0, 6).toUpperCase())) deny();
    if (!valid()) deny();
    const access = await token(owner);
    await check(owner);
    if (!valid() || current().access !== access) deny();
    const response = wire.seal(input.key, { kind: 'hush', owner, nonce, access, expiresAt: now() + 60000 });
    wire.write(nonce + '.reply', response);
    if (!renew) grant = { fingerprint, owner, until: now() + 8 * 3600000 };
  }
  return { connect, revoke };
};
