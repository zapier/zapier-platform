'use strict';

// Used by test/tools/lock-builtins.js.
//
// core decrypts stashed bundles with fernet, and fernet adds a method to
// String.prototype when it loads. That only works if core loads fernet before
// the handler locks the built-ins, which is the case as long as core requires
// it at the top of a module. This makes one call, so that the lock is on, and
// then decrypts. It has to be a child process: the test runner's own process
// has loaded fernet already.
const crypto = require('crypto');

const core = require('../..');

const app = {
  version: '1.0.0',
  platformVersion: '1.0.0',
  triggers: {
    whoami: {
      key: 'whoami',
      noun: 'Who',
      display: { label: 'Who', description: 'Any call.' },
      operation: { perform: () => [{ id: 1 }] },
    },
  },
};

const encrypt = (data, secretKey) => {
  const fernet = require('fernet');
  const key = crypto
    .createHash('sha256')
    .update(secretKey)
    .digest()
    .subarray(0, 32)
    .toString('base64url');
  const token = new fernet.Token({
    secret: new fernet.Secret(key),
    token: '',
    ttl: 0,
  });
  return token.encode(JSON.stringify(data));
};

const main = async () => {
  await core.createAppHandler(app)({
    command: 'execute',
    method: 'triggers.whoami.operation.perform',
    bundle: {},
  });

  // Not before the call: requiring it here first would load fernet before the
  // lock even if core itself no longer did.
  const {
    decryptBundleWithSecret,
  } = require('../../src/tools/bundle-encryption');
  const decrypted = decryptBundleWithSecret(
    encrypt({ stashed: 'bundle' }, 'secret'),
    'secret',
  );
  console.log(
    JSON.stringify({
      locked: !Object.isExtensible(String.prototype),
      decrypted,
    }),
  );
};

// The test runner loads every file under test/. Run only as a script.
if (require.main === module) {
  main();
}
