/* globals describe, it */
import 'should';

import zapier from 'zapier-platform-core';

import App from '../index';
const appTester = zapier.createAppTester(App);

describe('My Test', () => {
  it('should test the auth succeeds', async () => {
    const bundle = {
      authData: {
        username: 'user',
        password: 'secret',
      },
    };

    const result = await appTester(App.authentication.test, bundle);
    result.username.should.eql('Bret');
  });

  it('should test the auth fails', () => {
    const bundle = {
      authData: {
        username: 'user',
        password: 'boom',
      },
    };

    return appTester(App.authentication.test, bundle).should.be.rejected();
  });
});
