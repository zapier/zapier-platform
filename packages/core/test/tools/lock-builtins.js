'use strict';

const should = require('should');

const path = require('path');
const { execFile } = require('child_process');

const runFixture = (name, ...args) =>
  new Promise((resolve) => {
    execFile(
      process.execPath,
      [path.join(__dirname, '..', 'fixtures', name), ...args],
      { env: { ...process.env, NODE_ENV: 'test' } },
      (err, stdout, stderr) => {
        resolve({
          exitCode: err ? err.code : 0,
          output: stdout ? JSON.parse(stdout) : null,
          stderr,
        });
      },
    );
  });

const twoInvocations = (change) => runFixture('two-invocations.js', change);

const shouldEndProcess = async (change, names) => {
  const { exitCode, output, stderr } = await twoInvocations(change);
  exitCode.should.eql(1);
  should(output).eql(null);
  stderr.should.containEql(`for changed built-ins: ${names}`);
};

describe('lock-builtins', () => {
  it("should not break core's own use of a library that adds to a built-in", async () => {
    const { exitCode, output } = await runFixture('decrypt-after-lock.js');
    exitCode.should.eql(0);
    output.should.eql({ locked: true, decrypted: { stashed: 'bundle' } });
  });

  describe('two invocations in one process', () => {
    it('should serve both invocations', async () => {
      const { exitCode, output } = await twoInvocations('none');
      exitCode.should.eql(0);
      output.should.eql({
        first: [{ id: 'first' }],
        second: [{ id: 'second' }],
        added: 0,
      });
    });

    it('should not let an invocation add to the prototypes', async () => {
      const { exitCode, output } = await twoInvocations('addToPrototypes');
      exitCode.should.eql(0);
      output.added.should.eql(0);
      output.second.should.eql([{ id: 'second' }]);
    });

    it('should end the process when a built-in method was replaced with a value', () =>
      shouldEndProcess('replaceMethod', 'Object.prototype.hasOwnProperty'));

    it('should end the process when a built-in function was replaced with a value', () =>
      shouldEndProcess('replaceFunction', 'String.raw'));

    it('should end the process when a value was added to a built-in function', () =>
      shouldEndProcess('addToFunction', 'Object.defaults'));

    it("should end the process when a built-in function's parent was changed", () =>
      shouldEndProcess('changeParent', 'String.__proto__'));

    it('should end the process when a built-in method was removed', () =>
      shouldEndProcess('removeMethod', 'Object.prototype.hasOwnProperty'));

    it('should end the process when a value was added to a built-in method', () =>
      shouldEndProcess(
        'addToMethod',
        'Object.keys.added, Array.prototype.map.added',
      ));

    it('should end the process when a built-in was copied onto another', () =>
      shouldEndProcess('copyBuiltin', 'Object.constructor'));
  });

  // These change real built-ins of the test process, and put them back.
  /* eslint-disable no-extend-native */
  describe('findChangedBuiltins', () => {
    const {
      lockBuiltins,
      findChangedBuiltins,
    } = require('../../src/tools/lock-builtins');

    const withReplaced = (holder, key, value, fn) => {
      const original = Object.getOwnPropertyDescriptor(holder, key);
      Object.defineProperty(holder, key, { ...original, value });
      try {
        return fn();
      } finally {
        Object.defineProperty(holder, key, original);
      }
    };

    before(() => {
      lockBuiltins();
    });

    it('should find nothing when nothing changed', () => {
      findChangedBuiltins().should.eql([]);
    });

    it('should name a built-in that holds a value in place of a function', () => {
      withReplaced(String.prototype, 'anchor', { name: 'x' }, () =>
        findChangedBuiltins(),
      ).should.eql(['String.prototype.anchor']);

      withReplaced(Number, 'isSafeInteger', 'x', () =>
        findChangedBuiltins(),
      ).should.eql(['Number.isSafeInteger']);
    });

    it('should leave alone a function that the app added to a built-in', () => {
      Number.addedByTheApp = () => 'polyfill';
      Number.addedData = 'x';
      try {
        findChangedBuiltins().should.eql(['Number.addedData']);
      } finally {
        delete Number.addedByTheApp;
        delete Number.addedData;
      }
    });

    // On a function, not a prototype: a locked prototype cannot be given a
    // removed property back, so that case runs in a child process above.
    it('should name a built-in that was removed', () => {
      const original = Object.getOwnPropertyDescriptor(Number, 'isSafeInteger');
      delete Number.isSafeInteger;
      let changed;
      try {
        changed = findChangedBuiltins();
      } finally {
        Object.defineProperty(Number, 'isSafeInteger', original);
      }
      changed.should.eql(['Number.isSafeInteger']);
    });

    it('should name a built-in that became an accessor with nothing to read', () => {
      const original = Object.getOwnPropertyDescriptor(
        String.prototype,
        'anchor',
      );
      const changedWith = (descriptor) => {
        Object.defineProperty(String.prototype, 'anchor', descriptor);
        try {
          return findChangedBuiltins();
        } finally {
          Object.defineProperty(String.prototype, 'anchor', original);
        }
      };
      changedWith({ get: undefined, configurable: true }).should.eql([
        'String.prototype.anchor',
      ]);
      // A getter is a function: the app's code put it there.
      changedWith({ get: () => () => 'spy', configurable: true }).should.eql(
        [],
      );
    });

    it('should name a built-in that holds another built-in', () => {
      withReplaced(String.prototype, 'anchor', String.prototype.big, () =>
        findChangedBuiltins(),
      ).should.eql(['String.prototype.anchor']);

      withReplaced(Number, 'isSafeInteger', Function, () =>
        findChangedBuiltins(),
      ).should.eql(['Number.isSafeInteger']);
    });

    it('should name a built-in that holds a symbol', () => {
      withReplaced(String.prototype, 'anchor', Symbol('x'), () =>
        findChangedBuiltins(),
      ).should.eql(['String.prototype.anchor']);
    });

    it('should leave alone a built-in that the app replaced with a function', () => {
      withReplaced(
        String.prototype,
        'anchor',
        () => 'patched',
        () => findChangedBuiltins(),
      ).should.eql([]);
    });

    it('should still let an object override what it inherits', () => {
      const obj = {};
      obj.toString = () => 'mine';
      String(obj).should.eql('mine');

      function Parent() {}
      function Child() {}
      Child.prototype = Object.create(Parent.prototype);
      Child.prototype.constructor = Child;
      new Child().constructor.should.equal(Child);

      class List extends Array {}
      List.from([1, 2]).should.be.instanceof(List);

      findChangedBuiltins().should.eql([]);
    });

    it('should end the process even if the message cannot be written', () => {
      const { checkBuiltins } = require('../../src/tools/lock-builtins');
      const originalError = console.error;
      const originalExit = process.exit;
      const exitCodes = [];
      console.error = () => {
        throw new Error('cannot write');
      };
      process.exit = (code) => {
        exitCodes.push(code);
      };
      try {
        withReplaced(Number, 'isSafeInteger', 'x', () => {
          try {
            checkBuiltins();
          } catch (err) {
            // Only reached here because process.exit is replaced.
          }
        });
      } finally {
        console.error = originalError;
        process.exit = originalExit;
      }
      exitCodes.should.eql([1]);
    });

    it('should keep getOwn working when hasOwnProperty was replaced', () => {
      const { getOwn } = require('../../src/tools/data');
      const read = withReplaced(Object.prototype, 'hasOwnProperty', 'x', () => [
        getOwn({ name: 'own' }, 'name'),
        getOwn(Object.create({ name: 'inherited' }), 'name'),
      ]);
      read.should.eql(['own', undefined]);
    });

    it('should refuse a property added to a locked prototype', () => {
      (() => {
        Array.prototype.added = 'x';
      }).should.throw(TypeError);
      should([].added).equal(undefined);
    });
  });
});
