'use strict';

require('should');

const path = require('path');
const schemaTools = require('../../src/tools/schema-tools');

describe('schema-tools', () => {
  describe('makeFunction', () => {
    it('should make a function', () => {
      const func = schemaTools.makeFunction('return [{ id: 1234 }];');
      return func().should.finally.deepEqual([{ id: 1234 }]);
    });

    it('should throw when node require is used', () => {
      const body = `
        console.log('running override');
        const crypto = require('crypto');
        return crypto.createHash('md5').update('abc').digest('hex');
      `;

      const func = schemaTools.makeFunction(body);
      return func().should.be.rejectedWith(/require is not defined/);
    });

    it('should gracefully handle bad code', () => {
      const func = schemaTools.makeFunction('return [{ id: 12');
      func.should.throw(SyntaxError);
    });
  });

  describe('requireOrLazyError', () => {
    it('should require properly', () => {
      const funcPath = path.resolve('test/moduleuserapp/export-func');
      const func = schemaTools.requireOrLazyError(funcPath);
      func().should.deepEqual([{ id: 1234 }]);
    });

    it('should wrap non-function fails', () => {
      const funcPath = path.resolve('test/moduleuserapp/index');
      const func = schemaTools.requireOrLazyError(funcPath);
      func.should.throw(/does not export a function/);
    });

    it('should wrap require fails', () => {
      const func = schemaTools.requireOrLazyError('not/a/real/pathjs');
      func.should.throw(/Cannot find module/);
    });
  });

  describe('findSourceRequireFunctions', () => {
    it('should replace beforeRequest source', () => {
      const appRaw = {
        beforeRequest: [{ source: 'return a - b;', args: ['a', 'b'] }],
      };
      const app = schemaTools.findSourceRequireFunctions(appRaw);
      return app.beforeRequest[0](123, 23).should.finally.eql(100);
    });

    it('should replace async function source', () => {
      const source = `
        const one = await promiseOne;
        const two = await promiseTwo;
        return one + two;
      `;
      const appRaw = {
        beforeRequest: [{ source, args: ['promiseOne', 'promiseTwo'] }],
      };
      const app = schemaTools.findSourceRequireFunctions(appRaw);
      return app.beforeRequest[0](
        Promise.resolve(123),
        Promise.resolve(456),
      ).should.finally.eql(579);
    });

    describe('with prototype properties', () => {
      const inheriting = (inherited, own) =>
        Object.assign(Object.create(inherited), own);

      it('should only compile an own source', () => {
        const field = inheriting(
          { source: 'return "prototype";' },
          { key: 'a' },
        );
        const app = schemaTools.findSourceRequireFunctions({
          inputFields: [field],
        });
        app.inputFields[0].should.not.be.a.Function();
        app.inputFields[0].key.should.eql('a');
      });

      it('should only use own args', () => {
        const perform = inheriting(
          { args: ['bundle', 'z'] },
          { source: 'return bundle;' },
        );
        const app = schemaTools.findSourceRequireFunctions({ perform });
        return app.perform('z', 'bundle').should.finally.eql('bundle');
      });

      it('should only require an own path', () => {
        const funcPath = path.resolve('test/moduleuserapp/export-func');
        const field = inheriting({ require: funcPath }, { key: 'a' });
        const app = schemaTools.findSourceRequireFunctions({
          inputFields: [field],
        });
        app.inputFields[0].should.not.be.a.Function();
      });
    });
  });
});
