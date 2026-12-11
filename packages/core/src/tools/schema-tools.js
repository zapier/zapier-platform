'use strict';

const dataTools = require('./data');

// AsyncFunction is not a global object and can be obtained in this way
// https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/AsyncFunction
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

const makeFunction = (source, args = []) => {
  try {
    return new AsyncFunction(...args, source);
  } catch (err) {
    return () => {
      throw err;
    };
  }
};

const requireOrLazyError = (path) => {
  try {
    const func = require(path);
    if (typeof func === 'function') {
      return func;
    }
    throw new Error(`${path} does not export a function!`);
  } catch (err) {
    return () => {
      throw err;
    };
  }
};

const maybeResolveFunctionObj = (obj) => {
  if (obj && typeof obj === 'object') {
    const keys = Object.keys(obj);
    if (keys.length === 1 || keys.length === 2) {
      const source = dataTools.getOwn(obj, 'source');
      const requirePath = dataTools.getOwn(obj, 'require');
      if (typeof source === 'string' && source.includes('return')) {
        const args = dataTools.getOwn(obj, 'args') || ['z', 'bundle'];
        return makeFunction(source, args);
      } else if (typeof requirePath === 'string' && requirePath) {
        return requireOrLazyError(requirePath);
      }
    }
  }
  return obj;
};

const findSourceRequireFunctions = (appRaw) => {
  return dataTools.recurseReplace(appRaw, maybeResolveFunctionObj, {
    all: true,
  });
};

// Single-pass deep clone that also compiles inline {source}/{require} nodes,
// avoiding separate deepCopy + recurseReplace walks over the entire app definition.
const cloneAndFindSourceRequireFunctions = (appRaw) => {
  const seen = new WeakMap();

  const walk = (val) => {
    if (val === null || typeof val !== 'object') {
      return val;
    }

    const resolved = maybeResolveFunctionObj(val);
    if (resolved !== val) {
      return resolved;
    }

    if (seen.has(val)) {
      return seen.get(val);
    }

    if (Array.isArray(val)) {
      const copy = new Array(val.length);
      seen.set(val, copy);
      for (let i = 0; i < val.length; i++) {
        copy[i] = walk(val[i]);
      }
      return copy;
    }

    if (dataTools.isPlainObj(val)) {
      const copy = {};
      seen.set(val, copy);
      const keys = Object.keys(val);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        copy[k] = walk(val[k]);
      }
      return copy;
    }

    // Fallback for exotic objects (Date, RegExp, Map, Set, Buffer, class instances)
    return dataTools.deepCopy(val);
  };

  return walk(appRaw);
};

module.exports = {
  makeFunction,
  requireOrLazyError,
  findSourceRequireFunctions,
  cloneAndFindSourceRequireFunctions,
};
