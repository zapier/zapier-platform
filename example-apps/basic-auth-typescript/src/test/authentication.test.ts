import { describe, expect, it } from 'vitest';
import zapier from 'zapier-platform-core';

import App from '../index.js';
const appTester = zapier.createAppTester(App);

describe('basic auth', () => {
  it('automatically has Authorize Header add', async () => {
    const bundle = {
      authData: {
        username: 'user',
        password: 'secret',
      },
    };

    const result = await appTester(App.authentication.test, bundle);

    expect(result.username).toBe('Bret');
  });

  it('fails on bad auth', async () => {
    const bundle = {
      authData: {
        username: 'user',
        password: 'badpwd',
      },
    };

    try {
      await appTester(App.authentication.test, bundle);
    } catch (err) {
      expect(err.message).toContain(
        'The username and/or password you supplied is incorrect',
      );
      return;
    }
    throw new Error('appTester should have thrown');
  });
});
