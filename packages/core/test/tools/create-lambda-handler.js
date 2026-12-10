'use strict';

require('should');

const createLambdaHandler = require('../../src/tools/create-lambda-handler');

describe('create-lambda-handler', () => {
  const whoami = (perform) => ({
    key: 'whoami',
    noun: 'Who',
    display: { label: 'Who', description: 'Says which definition ran.' },
    operation: { perform },
  });

  const app = {
    version: '1.0.0',
    platformVersion: '1.0.0',
    triggers: { whoami: whoami(() => [{ id: 'the app' }]) },
  };

  const override = {
    ...app,
    triggers: {
      whoami: whoami({ source: 'return [{ id: "the override" }];' }),
    },
  };

  const event = {
    command: 'execute',
    method: 'triggers.whoami.operation.perform',
    bundle: {},
  };

  describe('appRawOverride', () => {
    it('should replace the app definition with the override', async () => {
      const handler = createLambdaHandler(app);
      const { results } = await handler({ ...event, appRawOverride: override });
      results.should.eql([{ id: 'the override' }]);
    });

    it("should only use the event's own override", async () => {
      const handler = createLambdaHandler(app);
      const inheritingEvent = Object.assign(
        Object.create({ appRawOverride: override }),
        event,
      );
      const { results } = await handler(inheritingEvent);
      results.should.eql([{ id: 'the app' }]);
    });
  });
});
