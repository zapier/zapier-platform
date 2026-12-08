'use strict';

const http = require('http');
const https = require('https');
const should = require('should');

const fetch = require('../../src/tools/fetch');
const addDigestAuthHeader = require('../../src/http-middlewares/before/add-digest-auth-header');
const {
  classifyAddress,
  getDefaultAgent,
  guardedLookup,
  isDisallowedHost,
} = require('../../src/tools/outbound-address-guard');

const LAMBDA_ENV_VARS = [
  'AWS_LAMBDA_FUNCTION_NAME',
  'AWS_LAMBDA_FUNCTION_VERSION',
];

const insideLambda = () => {
  process.env.AWS_LAMBDA_FUNCTION_NAME = 'test-function';
};

const shouldBeBlocked = async (promise) => {
  const err = await promise.then(
    () => null,
    (e) => e,
  );
  should.exist(err, 'the request was not blocked');
  err.code.should.eql('EDISALLOWEDADDRESS');
};

describe('outbound-address-guard', () => {
  let savedEnv;

  beforeEach(() => {
    savedEnv = {};
    for (const name of LAMBDA_ENV_VARS) {
      savedEnv[name] = process.env[name];
      delete process.env[name];
    }
  });

  afterEach(() => {
    for (const name of LAMBDA_ENV_VARS) {
      if (savedEnv[name] === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = savedEnv[name];
      }
    }
  });

  describe('classifyAddress', () => {
    const cases = {
      '127.0.0.1': 'loopback',
      '127.255.0.9': 'loopback',
      '0.0.0.0': 'unspecified',
      '169.254.1.1': 'link-local',
      '169.254.255.254': 'link-local',
      '::1': 'loopback',
      '[::1]': 'loopback',
      '::': 'unspecified',
      '::ffff:127.0.0.1': 'loopback',
      '::ffff:7f00:1': 'loopback',
      '::ffff:169.254.1.1': 'link-local',
      'fe80::1': 'link-local',
      'fe80::1%eth0': 'link-local',
      '10.0.0.1': null,
      '172.16.0.1': null,
      '192.168.1.1': null,
      '8.8.8.8': null,
      '2001:db8::1': null,
      'example.com': null,
      '': null,
    };

    for (const [address, kind] of Object.entries(cases)) {
      it(`should classify ${address || 'an empty string'} as ${kind}`, () => {
        should(classifyAddress(address)).eql(kind);
      });
    }
  });

  describe('isDisallowedHost', () => {
    it('should refuse link-local addresses everywhere', () => {
      isDisallowedHost('169.254.1.1').should.be.true();
      insideLambda();
      isDisallowedHost('169.254.1.1').should.be.true();
    });

    it('should allow loopback and unspecified addresses outside Lambda', () => {
      isDisallowedHost('127.0.0.1').should.be.false();
      isDisallowedHost('localhost').should.be.false();
      isDisallowedHost('0.0.0.0').should.be.false();
    });

    it('should refuse loopback and unspecified addresses inside Lambda', () => {
      insideLambda();
      isDisallowedHost('127.0.0.1').should.be.true();
      isDisallowedHost('[::1]').should.be.true();
      isDisallowedHost('localhost').should.be.true();
      isDisallowedHost('LOCALHOST.').should.be.true();
      isDisallowedHost('api.localhost').should.be.true();
      isDisallowedHost('0.0.0.0').should.be.true();
    });

    it('should allow private network ranges, which VPC pools reach on purpose', () => {
      insideLambda();
      isDisallowedHost('10.0.0.1').should.be.false();
      isDisallowedHost('192.168.1.1').should.be.false();
      isDisallowedHost('example.com').should.be.false();
    });
  });

  describe('guardedLookup', () => {
    const lookup = (hostname, options) =>
      new Promise((resolve, reject) => {
        guardedLookup(hostname, options, (err, address) =>
          err ? reject(err) : resolve(address),
        );
      });

    it('should fail when a name resolves to a disallowed address', async () => {
      insideLambda();
      await shouldBeBlocked(lookup('127.0.0.1', {}));
      await shouldBeBlocked(lookup('127.0.0.1', { all: true }));
    });

    it('should pass through an allowed address', async () => {
      (await lookup('127.0.0.1', {})).should.eql('127.0.0.1');
    });
  });

  describe('fetch', () => {
    let server;
    let baseUrl;

    before((done) => {
      server = http.createServer((req, res) => {
        if (req.url === '/redirect-to-link-local') {
          res.writeHead(302, { Location: 'http://169.254.1.1/' });
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('local server');
      });
      server.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        done();
      });
    });

    after((done) => {
      server.close(done);
    });

    it('should see through number forms of an address', async () => {
      insideLambda();
      for (const url of [
        'http://2130706433/',
        'http://0x7f.1/',
        'http://0177.0.0.1/',
        'http://127.1/',
        'http://169.254.1.1./',
        'http://[::ffff:a9fe:101]/',
      ]) {
        await shouldBeBlocked(fetch(url));
      }
    });

    it('should refuse a link-local address before sending anything', async () => {
      await shouldBeBlocked(fetch('http://169.254.1.1/'));
    });

    it('should reach a local server outside Lambda', async () => {
      const response = await fetch(`${baseUrl}/`);
      (await response.text()).should.eql('local server');
    });

    it('should refuse a local server inside Lambda', async () => {
      insideLambda();
      await shouldBeBlocked(fetch(`${baseUrl}/`));
    });

    it('should refuse a redirect hop to a disallowed address', async () => {
      await shouldBeBlocked(fetch(`${baseUrl}/redirect-to-link-local`));
    });

    it("should keep the app's own agent and give it the guarded lookup", async () => {
      const agent = new http.Agent();
      const response = await fetch(`${baseUrl}/`, { agent });
      (await response.text()).should.eql('local server');
      agent.options.lookup.should.equal(guardedLookup);
      agent.destroy();
    });

    describe('without an agent', () => {
      const originalHttpAgent = http.globalAgent;
      let originalLookup;

      beforeEach(() => {
        originalLookup = originalHttpAgent.options.lookup;
      });

      afterEach(() => {
        http.globalAgent = originalHttpAgent;
        if (originalLookup === undefined) {
          delete originalHttpAgent.options.lookup;
        } else {
          originalHttpAgent.options.lookup = originalLookup;
        }
      });

      it("should use Node's global agent and give it the guarded lookup", async () => {
        getDefaultAgent('http:').should.equal(http.globalAgent);
        getDefaultAgent('https:').should.equal(https.globalAgent);

        const response = await fetch(`${baseUrl}/`);
        (await response.text()).should.eql('local server');
        http.globalAgent.options.lookup.should.equal(guardedLookup);
      });

      it('should follow a global agent that the app replaced', async () => {
        const replacement = new http.Agent();
        http.globalAgent = replacement;
        try {
          const response = await fetch(`${baseUrl}/`);
          (await response.text()).should.eql('local server');
          replacement.options.lookup.should.equal(guardedLookup);
        } finally {
          replacement.destroy();
        }
      });
    });
  });

  describe('digest auth pre-request', () => {
    it('should refuse a disallowed address', async () => {
      await shouldBeBlocked(
        addDigestAuthHeader(
          { url: 'http://169.254.1.1/', method: 'GET' },
          {},
          { authData: { username: 'u', password: 'p' } },
        ),
      );
    });
  });
});
