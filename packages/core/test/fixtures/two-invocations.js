// Used by test/tools/lock-builtins.js.
//
// Makes two invocations through the Lambda handler in one process, the way a
// warm Lambda does. The first runs the change named on the command line. It
// has to be a child process: the change applies to the whole process, and the
// handler may end it.
//
// Not in strict mode, so that a refused write fails as it does in sloppy code.
//
// Usage: node two-invocations.js <change>

const createLambdaHandler = require('../../src/tools/create-lambda-handler');

// The point of these changes is to change built-ins.
/* eslint-disable no-extend-native, no-self-assign */

const changes = {
  none: () => {},
  addToPrototypes: () => {
    Object.prototype.added = 'x';
    Array.prototype.added = 'x';
    String.prototype.added = 'x';
  },
  replaceMethod: () => {
    Object.prototype.hasOwnProperty = 'x';
  },
  replaceFunction: () => {
    String.raw = 'x';
  },
  addToFunction: () => {
    Object.defaults = { retries: 5 };
  },
  changeParent: () => {
    Object.setPrototypeOf(String, { added: 'x' });
  },
  removeMethod: () => {
    delete Object.prototype.hasOwnProperty;
  },
  addToMethod: () => {
    Object.keys.added = 'x';
    Array.prototype.map.added = 'x';
  },
  copyBuiltin: () => {
    Object.constructor = Object.constructor;
  },
};

const app = {
  version: '1.0.0',
  platformVersion: '1.0.0',
  triggers: {
    change: {
      key: 'change',
      noun: 'Change',
      display: { label: 'Change', description: 'Changes a built-in.' },
      operation: {
        perform: () => {
          changes[process.argv[2]]();
          return [{ id: 'first' }];
        },
      },
    },
    whoami: {
      key: 'whoami',
      noun: 'Who',
      display: { label: 'Who', description: 'A second invocation.' },
      operation: { perform: () => [{ id: 'second' }] },
    },
  },
};

const handler = createLambdaHandler(app);

const invoke = (method) =>
  handler({ command: 'execute', method, bundle: {} }).then(
    (response) => response.results,
    (err) => ({ error: String(err.message).split('\n')[0] }),
  );

const main = async () => {
  const first = await invoke('triggers.change.operation.perform');
  const second = await invoke('triggers.whoami.operation.perform');
  const added = [{}, [], 'a'].filter((value) => value.added !== undefined);
  console.log(JSON.stringify({ first, second, added: added.length }));
};

// The test runner loads every file under test/. Run only as a script.
if (require.main === module) {
  main();
}
