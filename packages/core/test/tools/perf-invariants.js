'use strict';

require('should');
const http = require('http');

const prepareResponse = require('../../src/http-middlewares/after/prepare-response');
const { prepareRequestLog } = require('../../src/http-middlewares/after/log-response');
const createHttpPatch = require('../../src/tools/create-http-patch');
const createLogger = require('../../src/tools/create-logger');
const { PARSED_JSON_CONTENT, PARSED_JSON_DATA } = require('../../src/constants');

describe('performance invariants', () => {
  describe('prepareResponse lazy json getter', () => {
    const makeFakeResp = (body, contentType = 'application/json') => ({
      url: 'https://example.com/items',
      status: 200,
      redirected: false,
      headers: {
        raw: () => ({ 'content-type': [contentType] }),
        get: (k) => (k.toLowerCase() === 'content-type' ? contentType : null),
      },
      text: async () => body,
      input: { url: 'https://example.com/items', skipThrowForStatus: false },
    });

    it('should parse JSON only once unless deprecated response.json is read', async () => {
      const origParse = JSON.parse;
      let parseCalls = 0;
      JSON.parse = (...args) => {
        parseCalls += 1;
        return origParse(...args);
      };

      try {
        const out = await prepareResponse(
          makeFakeResp('{"id":1,"nested":{"a":"b"}}'),
        );
        parseCalls.should.eql(1);
        out.data.should.eql({ id: 1, nested: { a: 'b' } });

        // Mutating out.data must NOT leak into out.json
        out.data.nested.a = 'mutated';
        out.json.should.eql({ id: 1, nested: { a: 'b' } });
        parseCalls.should.eql(2);

        // Subsequent reads of out.json should not re-parse
        out.json.nested.a.should.eql('b');
        parseCalls.should.eql(2);
      } finally {
        JSON.parse = origParse;
      }
    });

    it('should preserve property enumerability, reassignment, and work after Object.freeze', async () => {
      const out = await prepareResponse(makeFakeResp('{"x":42}'));
      Object.keys(out).should.containEql('json');
      Object.keys(out).should.containEql('data');

      // Reassignment works
      out.json = { replaced: true };
      out.json.should.eql({ replaced: true });

      // Works even if response is frozen before .json is ever read
      const frozen = await prepareResponse(makeFakeResp('{"frozen":true}'));
      Object.freeze(frozen);
      frozen.json.should.eql({ frozen: true });
    });

    it('should leave json undefined for non-JSON responses', async () => {
      const out = await prepareResponse(makeFakeResp('<html>ok</html>', 'text/html'));
      (out.data === undefined).should.eql(true);
      (out.json === undefined).should.eql(true);
      (PARSED_JSON_CONTENT in out).should.eql(false);
    });
  });

  describe('logger parsed-JSON reuse and static-secret cache invalidation', () => {
    it('should reuse parsed JSON without re-parsing and without leaking symbols', async () => {
      const body = JSON.stringify({ access_token: 'super-secret-value-12345', ok: true });
      const fakeResp = {
        url: 'https://example.com/oauth/token',
        status: 200,
        redirected: false,
        headers: {
          raw: () => ({ 'content-type': ['application/json'] }),
          get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : null),
        },
        text: async () => body,
        input: { url: 'https://example.com/oauth/token', method: 'POST', headers: {} },
      };

      const prepped = await prepareResponse(fakeResp);
      const { message, data } = prepareRequestLog(prepped.request, prepped);
      (PARSED_JSON_DATA in data).should.eql(true);
      Object.keys(data).should.not.containEql(String(PARSED_JSON_DATA));

      const logged = [];
      const logger = createLogger(
        {
          method: 'authentication.oauth2Config.refreshAccessToken',
          customLogger: (msg, logData) => logged.push({ msg, logData }),
          bundle: { authData: {}, inputData: {} },
        },
        {},
      );

      const origParse = JSON.parse;
      let parseCalls = 0;
      JSON.parse = (...args) => {
        parseCalls += 1;
        return origParse(...args);
      };

      try {
        await logger(message, data);
        parseCalls.should.eql(0);
      } finally {
        JSON.parse = origParse;
      }

      logged.length.should.eql(1);
      logged[0].logData.response_content.should.not.containEql('super-secret-value-12345');
      logged[0].logData.response_content.should.containEql(':censored:');
    });

    it('should detect mid-invocation mutations to authData and process.env', async () => {
      const logged = [];
      const event = {
        method: 'triggers.test.operation.perform',
        customLogger: (msg, logData) => logged.push({ msg, logData }),
        bundle: {
          authData: { api_key: 'initial-secret-111111' },
          inputData: {},
        },
      };
      const logger = createLogger(event, {});

      await logger('first initial-secret-111111', { log_type: 'console' });
      event.bundle.authData.api_key = 'rotated-secret-222222';
      process.env.TEST_MUTATED_SECRET_TOKEN = 'env-secret-333333';
      try {
        await logger(
          'second rotated-secret-222222 env-secret-333333',
          { log_type: 'console' },
        );
      } finally {
        delete process.env.TEST_MUTATED_SECRET_TOKEN;
      }

      logged[0].msg.should.not.containEql('initial-secret-111111');
      logged[1].msg.should.not.containEql('rotated-secret-222222');
      logged[1].msg.should.not.containEql('env-secret-333333');
    });
  });

  describe('createHttpPatch non-allowlisted response streaming', () => {
    it('should log <unsupported format> without wrapping response.emit or buffering binary chunks', async () => {
      const payload = Buffer.alloc(64 * 1024, 0x5a);
      const srv = http.createServer((req, res) => {
        res.writeHead(200, { 'content-type': 'application/octet-stream' });
        res.end(payload);
      });
      await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
      const { port } = srv.address();

      const logged = [];
      const logger = (msg, data) => logged.push({ msg, data });
      const target = { request: http.request.bind(http) };
      createHttpPatch({})(target, logger);

      try {
        let sawUnwrappedEmit = false;
        const received = await new Promise((resolve, reject) => {
          const req = target.request(
            `http://127.0.0.1:${port}/bin`,
            (res) => {
              sawUnwrappedEmit =
                res.emit === http.IncomingMessage.prototype.emit;
              let bytes = 0;
              res.on('data', (c) => {
                bytes += c.length;
              });
              res.on('end', () => resolve(bytes));
              res.on('error', reject);
            },
          );
          req.on('error', reject);
          req.end();
        });
        received.should.eql(payload.length);
        sawUnwrappedEmit.should.eql(true);
        logged.length.should.eql(1);
        logged[0].data.response_content.should.eql('<unsupported format>');
      } finally {
        srv.close();
      }
    });
  });
});
